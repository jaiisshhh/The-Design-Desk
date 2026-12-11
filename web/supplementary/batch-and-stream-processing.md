# Batch and Stream Processing

"Distributed computing with MapReduce" is listed under the primer's [under development](#under-development) topics, yet two of its worked solutions depend on it: [Mint.com](primer:solutions/system_design/mint/README.md) aggregates spending by category and [Amazon's sales rank](primer:solutions/system_design/sales_rank/README.md) computes the week's best sellers, both with MapReduce jobs written using the `mrjob` library. This lesson explains MapReduce, what replaced much of it, and how stream processing differs from batch processing.

## The MapReduce model

You write two functions; the framework handles distribution, retries and data movement.

```text
map(key1, value1)          -> list of (key2, value2)
shuffle: group every value2 by key2 across all mappers
reduce(key2, list(value2)) -> list of (key3, value3)
```

Word count, the canonical example:

```python
def map_words(_, line):
    for word in line.split():
        yield word.lower(), 1


def reduce_counts(word, counts):
    yield word, sum(counts)
```

## How it runs

1. **Split** the input (files in a distributed file system such as [GFS or HDFS](#real-world-architectures)) into chunks.
2. **Map** tasks run on the machines that already store those chunks (*data locality*), so data is not copied across the network first.
3. A **combiner** (a local mini-reduce) can pre-aggregate on each mapper — e.g. sum counts per word — to shrink the shuffle. This is only safe when the reduce operation is commutative and associative (a sum or max, but not an average computed directly).
4. **Partition** map output by key, typically `hash(key) mod R`, so all values for a key reach the same reducer.
5. **Shuffle and sort**: reducers fetch their partitions from every mapper and sort them by key.
6. **Reduce** tasks process each key's values and write output back to the distributed file system.
7. **Fault tolerance**: if a machine fails, the master re-runs its tasks elsewhere — including map tasks that had already finished, because their output lived on the failed machine's local disk. Slow machines ("stragglers") are handled by launching *backup* copies of the last remaining tasks and taking whichever copy finishes first.

### Disadvantage(s): MapReduce

* Every job writes its full output to the distributed file system (and map output to local disk), so multi-step pipelines and iterative algorithms (machine learning, graph algorithms), which chain many jobs, are slow.
* The two-function model is low-level; most teams now use SQL engines (Hive, Spark SQL, BigQuery) or dataflow APIs.
* Latency is minutes to hours — unsuitable for real-time features.

**Apache Spark** (linked in the primer's [real world architectures](#real-world-architectures)) keeps intermediate data in memory and plans whole pipelines as a graph of stages, which makes iterative and multi-stage jobs much faster.

## Batch vs stream processing

| | Batch | Stream |
|---|---|---|
| Input | Bounded (yesterday's logs) | Unbounded (events keep arriving) |
| Latency | Minutes to hours | Milliseconds to seconds |
| Typical output | Reports, training data, daily aggregates, search indexes | Alerts, live dashboards, fraud scores, trending topics |
| Reprocessing | Re-run the job | Replay the event log (see [event-driven architecture](supp:event-driven-architecture)) |
| Examples | MapReduce, Spark, Hive, BigQuery | Storm, Flink, Kafka Streams, Spark Structured Streaming |

## Core stream-processing concepts

* **Event time vs processing time**: when something happened vs when the system saw it. Mobile clients can deliver events minutes late, so aggregations should use event time.
* **Windows**: *tumbling* (fixed, non-overlapping: every 5 minutes), *sliding/hopping* (5-minute windows every minute), *session* (activity separated by a gap of inactivity).
* **Watermarks**: the processor's estimate that "no more events older than T will arrive", which decides when a window's result can be emitted. Events arriving after that are *late data* and need a policy (drop, update the result, side output).
* **State and checkpoints**: counts and joins keep state; periodic checkpoints record the state together with the input position, so after a crash the job rewinds to the last checkpoint and its internal state counts each event exactly once. Results it had already sent to external systems since that checkpoint can be sent again, which is why sinks must be idempotent or transactional (next bullet).
* **Delivery guarantees**: at-most-once, at-least-once, or *effectively-once* (at-least-once processing plus idempotent or transactional sinks — see [distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).
* **[Back pressure](#back-pressure)**: when a downstream operator is slow, upstream operators must slow down rather than buffer without limit.

## Lambda and Kappa architectures

* **Lambda architecture**: run a batch layer (accurate, recomputed periodically) and a speed layer (fast, approximate) in parallel, and merge their results at query time. Downside: the same logic is implemented twice.
* **Kappa architecture**: use only a stream processor over a replayable log; to change logic or fix a bug, start a new version of the job that reprocesses the retained log from the beginning into a new output, then switch readers to that output and stop the old job. This requires keeping enough history in the log.

## Where it shows up in interviews

* Analytics in the [Pastebin](primer:solutions/system_design/pastebin/README.md) solution (monthly visit stats do not need to be real time → batch).
* Sales rank and spending categories (batch MapReduce in the primer's solutions).
* "Trending topics" and "top K requests in a time interval" (primer additional questions) → streaming with windows, often with approximate counters from [probabilistic data structures](supp:probabilistic-data-structures).

## Source(s) and further reading

* [MapReduce: Simplified Data Processing on Large Clusters](http://static.googleusercontent.com/media/research.google.com/zh-CN/us/archive/mapreduce-osdi04.pdf) — linked from the primer
* [Apache Spark architecture](http://www.slideshare.net/AGrishchenko/apache-spark-architecture) — linked from the primer
* [Storm](http://www.slideshare.net/previa/storm-16094009) — linked from the primer
* [Streaming 101: The world beyond batch](https://www.oreilly.com/radar/the-world-beyond-batch-streaming-101/)
* [Questioning the Lambda Architecture](https://www.oreilly.com/radar/questioning-the-lambda-architecture/)
