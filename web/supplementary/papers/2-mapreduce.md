# Paper Notes: MapReduce

*Dean and Ghemawat, OSDI 2004.* The primer links the MapReduce paper from its [real world architectures](#real-world-architectures), and two of its worked solutions ([Mint.com](primer:solutions/system_design/mint/README.md) and [sales rank](primer:solutions/system_design/sales_rank/README.md)) use MapReduce jobs. The supplementary lesson [Batch and stream processing](supp:batch-and-stream-processing) explains the programming model; these notes focus on what the paper itself argued, how the system was built, and what has aged well.

## The problem it solved

Google engineers kept writing special-purpose programs that processed large amounts of raw data (crawled documents, request logs) to produce derived data: inverted indexes, link graphs, per-host page counts, the most frequent queries of a day. The computations themselves were usually simple. The hard part was everything around them: splitting the input across hundreds or thousands of machines, moving data between them, and surviving machine failures in the middle of a multi-hour job. Each team reimplemented that plumbing, and the simple logic disappeared under it.

MapReduce separated the two. Programmers write two functions; a library and runtime take care of parallelization, data distribution, load balancing and fault tolerance.

## Key design ideas

* **A functional programming model.** Inspired by `map` and `reduce` in Lisp and other functional languages:
    * `map(k1, v1) → list(k2, v2)` turns each input record into intermediate key/value pairs;
    * the framework groups all intermediate values by key;
    * `reduce(k2, list(v2)) → list(v2)` merges the values for one key.
  Because map and reduce calls are independent and (ideally) deterministic, the runtime can run them anywhere, in any order, and **re-run them after a failure** without changing the result.
* **Re-execution as the main fault-tolerance mechanism.** There is no checkpointing of user state. A failed task is simply run again.
* **Move computation to the data.** Input lives in [GFS](supp:papers/1-gfs), replicated three times. The scheduler tries to run each map task on a machine that holds a replica of its input, or at least one in the same rack, so most input is read from local disk rather than over the scarce cross-rack network.
* **Many more tasks than machines.** The input is split into `M` pieces (typically 16–64 MB each, matching GFS chunks) and the intermediate key space into `R` partitions. With `M` and `R` much larger than the number of machines, load balances dynamically and a failed machine's work spreads over many others. The paper mentions jobs with `M = 200,000` and `R = 5,000` on 2,000 machines.
* **Backup tasks for stragglers.** Near the end of a job, the master launches duplicate copies of the remaining in-progress tasks and uses whichever copy finishes first. A single slow machine (bad disk, overloaded host) would otherwise hold up the whole job. In the paper's sort benchmark, disabling backup tasks made the job take 44% longer.

## Architecture

```diagram
{
  "title": "MapReduce execution",
  "nodes": [
    { "id": "user", "type": "client", "label": "User program", "x": 0, "y": 1 },
    { "id": "master", "type": "scheduler", "label": "Master", "x": 2, "y": 1 },
    { "id": "input", "type": "object-store", "label": "Input splits (GFS)", "x": 0, "y": 4 },
    { "id": "map1", "type": "worker", "label": "Map worker 1", "x": 2, "y": 3 },
    { "id": "map2", "type": "worker", "label": "Map worker 2", "x": 2, "y": 5 },
    { "id": "local", "type": "object-store", "label": "Local disk partitions", "x": 4, "y": 4 },
    { "id": "red1", "type": "worker", "label": "Reduce worker 1", "x": 6, "y": 3 },
    { "id": "red2", "type": "worker", "label": "Reduce worker 2", "x": 6, "y": 5 },
    { "id": "output", "type": "object-store", "label": "Output files (GFS)", "x": 8, "y": 4 }
  ],
  "edges": [
    { "from": "user", "to": "master", "label": "submit job" },
    { "from": "master", "to": "map1", "label": "assign" },
    { "from": "input", "to": "map1", "label": "local read" },
    { "from": "input", "to": "map2", "label": "local read" },
    { "from": "map1", "to": "local", "label": "R partitions" },
    { "from": "map2", "to": "local", "label": "R partitions" },
    { "from": "local", "to": "red1", "label": "remote read" },
    { "from": "local", "to": "red2", "label": "remote read" },
    { "from": "red1", "to": "output" },
    { "from": "red2", "to": "output" }
  ]
}
```

1. The library splits the input into `M` pieces and starts copies of the program on a cluster. One copy is the **master**; the rest are **workers**.
2. The master assigns idle workers map or reduce tasks and tracks each task's state (idle, in progress, completed) and location.
3. A map worker reads its split, runs the user's map function, and buffers intermediate pairs. They are periodically written to the worker's **local disk**, divided into `R` regions by the partitioning function (default `hash(key) mod R`). Their locations are reported to the master.
4. Reduce workers fetch their partition from every map worker with remote reads, **sort by key** (externally if it does not fit in memory) so equal keys are adjacent, and call the reduce function once per key.
5. Each reduce task writes one output file to GFS. When all tasks finish, control returns to the user program.

Refinements described in the paper include a **combiner** (a partial reduce on the map side, e.g. summing word counts locally to shrink the shuffle), custom partitioners (e.g. `hash(hostname(url)) mod R` so all pages of a host end up in one file), guaranteed key order within a partition, **skipping bad records** that deterministically crash user code, counters, and a status web page.

## Consistency and failure semantics

* **Worker failure.** The master pings workers. If one stops answering, its in-progress tasks are rescheduled. Its **completed map tasks are re-run too**, because their output lives on the dead machine's local disk; completed reduce tasks are not, because their output is already in GFS.
* **Atomic commits of task output.** Map tasks report their output files to the master only on completion (duplicates from backup copies are ignored); reduce tasks write to a temporary file and atomically rename it to the final name, so even if two copies of a reduce task finish, the file system holds exactly one output.
* **Deterministic operators give sequential semantics.** If map and reduce are deterministic, the distributed output equals what a sequential run would produce. With non-deterministic operators the guarantees are weaker but still well defined per reduce output.
* **Master failure.** The paper's implementation simply aborted the job if the single master failed (rare, since there is only one) and let the client retry; checkpointing the master was described as possible but not done.

## What to borrow in interviews

* **Data locality**: ship code to data, not data to code, whenever the data is large.
* **Idempotent, deterministic tasks + re-execution** are a simpler fault-tolerance story than distributed checkpoints; the same idea underlies retries in queues ([distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).
* **Over-partition the work** (many small tasks) for load balancing and fast recovery, the same reason databases create many more shards than servers ([consistent hashing](supp:consistent-hashing)).
* **Hedge against stragglers** with backup tasks: the batch-world version of hedged requests in [scatter-gather](supp:scatter-gather).
* **Use a combiner** to cut network traffic whenever the reduce function is associative and commutative (sums, counts, max).
* For offline analytics in a design (daily reports, sales rank, search index building), "a nightly batch job over the logs" is a legitimate answer; say what it reads, how it partitions by key and where it writes.

## Limitations and criticisms

* **Disk between every stage.** Intermediate data is materialized on local disks and outputs in the distributed file system, so multi-stage pipelines and iterative algorithms (machine learning, graph processing) are slow. Apache Spark's in-memory datasets and stage graphs largely replaced hand-written MapReduce for these workloads.
* **Low-level programming model.** Joins, filters and aggregations have to be expressed as chains of map and reduce steps. Higher-level layers (Hive, Pig, and later SQL engines and dataflow APIs such as Google's FlumeJava and Cloud Dataflow) took over.
* **Batch latency** of minutes to hours; unsuitable for real-time features, which moved to stream processors ([batch and stream processing](supp:batch-and-stream-processing)).
* Database researchers criticized it at the time for ignoring decades of work on schemas, indexes and query optimization; much of that functionality was later rebuilt on top of it.
* **Single master** per job and a shuffle that is all-to-all across the network.

## How it relates to other topics

* The open-source **Hadoop MapReduce** reimplemented this design on top of HDFS, and the primer's solutions use the `mrjob` library to write jobs for it.
* [Sharding](#sharding): partitioning intermediate keys with `hash(key) mod R` is hash sharding; skewed keys create the same hot-spot problems.
* [Asynchronism](#asynchronism) and [task queues](#task-queues): a master handing tasks to a pool of workers is the same pattern at cluster scale.
* [GFS](supp:papers/1-gfs) provides the input, output and locality information; [Bigtable](supp:papers/3-bigtable) tables can also serve as MapReduce input and output.

## Source(s) and further reading

* [MapReduce: Simplified Data Processing on Large Clusters (Dean and Ghemawat, OSDI 2004)](http://static.googleusercontent.com/media/research.google.com/zh-CN/us/archive/mapreduce-osdi04.pdf) — linked from the primer
* [Apache Hadoop MapReduce tutorial](https://hadoop.apache.org/docs/stable/hadoop-mapreduce-client/hadoop-mapreduce-client-core/MapReduceTutorial.html)
* [mrjob documentation](https://mrjob.readthedocs.io/en/latest/)
* [Apache Spark architecture](http://www.slideshare.net/AGrishchenko/apache-spark-architecture) — linked from the primer
