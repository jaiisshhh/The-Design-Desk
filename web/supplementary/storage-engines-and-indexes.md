# Storage Engines and Indexes: B-Trees, LSM-Trees and Inverted Indexes

The primer's [SQL tuning](#sql-tuning) lesson says indices are "usually represented as self-balancing B-tree", and its [wide column store](#wide-column-store) lesson mentions that Bigtable, HBase and Cassandra keep keys in sorted order. This lesson looks one level down: how databases actually store and index data, and why that determines read and write performance.

## B-trees

Most relational databases (PostgreSQL, MySQL's InnoDB, SQL Server, Oracle) use **B-trees** (strictly, B+ trees) as their standard index structure. Some also store the table itself in one: InnoDB keeps rows inside the primary-key B-tree (a *clustered index*), whereas PostgreSQL keeps rows in an unordered *heap* file and its B-tree indexes point into it.

* Data lives in fixed-size **pages** (8 KB in PostgreSQL, 16 KB by default in InnoDB).
* Each internal page holds hundreds of keys and child pointers, so the tree is shallow. Assuming about 500 entries per page, a three-level tree (root → 500 internal pages → 250,000 leaf pages) indexes about 500³ ≈ 125 million keys, and a fourth level raises that to about 62 billion. A lookup reads only a handful of pages, most of them cached in memory.
* Pages are modified **in place**. When an insert hits a full page, the page is **split** into two and the parent gets a new pointer.
* A **write-ahead log (WAL)** records every change before pages are modified, so a crash can be recovered.

Implications:

* Fast point lookups and range scans (`ORDER BY`, `BETWEEN`), which is why the primer recommends indices on columns used in `SELECT`, `GROUP BY`, `ORDER BY` and `JOIN`.
* Each write may touch several random pages (plus the WAL), so heavy write loads cause random I/O.
* In InnoDB the table itself is a B-tree **clustered** by primary key. Random primary keys (e.g. UUIDv4) cause page splits all over the tree; time-ordered keys append at the end (see [Unique ID generation](supp:unique-id-generation)).

## LSM-trees

Log-structured merge trees optimize for writes. Used by Bigtable, HBase, Cassandra, LevelDB and RocksDB.

```text
write ──► WAL (append) + memtable (sorted, in memory)
                         │ full
                         ▼
              flush to an immutable sorted file (SSTable) on disk
                         │
              background compaction merges SSTables, drops overwritten values and tombstones
```

* **Writes** are sequential appends — very high throughput, friendly to SSDs and HDDs.
* **Reads** check the memtable and then SSTables from newest to oldest. Per-file **[Bloom filters](supp:probabilistic-data-structures)** let a read skip files that definitely do not contain the key.
* **Deletes** write a *tombstone* marker that compaction eventually removes.
* **Compaction strategies**: *size-tiered* (merge similarly sized files; cheaper writes, more space) and *leveled* (keep non-overlapping levels; better reads, more rewriting).

| | B-tree | LSM-tree |
|---|---|---|
| Write pattern | In-place, random page writes | Sequential appends + background compaction |
| Read pattern | One tree traversal | Memtable + several SSTables (mitigated by Bloom filters) |
| Write amplification | Page + WAL rewrites | Data rewritten by each compaction |
| Space | Fragmentation from splits | Temporary duplicates until compaction; compresses well |
| Predictability | Steady | Compaction can cause latency spikes |
| Typical engines | PostgreSQL, InnoDB | RocksDB, Cassandra, HBase |

## Other index types

* **Hash indexes**: an in-memory hash map from key to file offset (Bitcask, used by Riak, works this way). Very fast point lookups, no range scans, all keys must fit in memory.
* **Composite indexes**: on `(country, city, created_at)`. The entries are sorted by `country`, then `city`, then `created_at`, so the index serves queries that filter on a **leftmost prefix** (`country`, or `country` + `city`, optionally with a range on `created_at`). A filter on `city` alone cannot use it efficiently (some engines can "skip scan" over the distinct `country` values, but don't rely on it).
* **Covering indexes**: include every column a query needs, so the query can be answered from the index without reading the table rows.
* **Secondary indexes on sharded data**: local vs global — see [Scatter-gather](supp:scatter-gather).
* **Geospatial indexes**: see [Geospatial indexing](supp:geospatial-indexing).

## Inverted indexes and full-text search

Storing documents is a *forward* mapping: document → the words it contains. Finding every document that mentions a word would then mean scanning them all. An **inverted index** flips this around: it maps each **term** to the list of documents that contain it (its *postings list*), which is what makes search engines fast.

```python
import re
from collections import defaultdict


def tokenize(text):
    return re.findall(r"[a-z0-9]+", text.lower())


def build_index(docs):
    """docs: {doc_id: text} -> {term: sorted list of doc_ids}"""
    index = defaultdict(set)
    for doc_id, text in docs.items():
        for term in tokenize(text):
            index[term].add(doc_id)
    return {term: sorted(ids) for term, ids in index.items()}


def search(index, query):
    """AND query: documents that contain every term."""
    postings = [set(index.get(term, ())) for term in tokenize(query)]
    return sorted(set.intersection(*postings)) if postings else []
```

Real search engines add:

* **Analysis**: lower-casing, stemming ("caching" → "cach"), stop words, synonyms.
* **Positions** in postings lists, for phrase queries.
* **Ranking** with TF-IDF or BM25 (a term scores higher when it appears often in this document but in few documents overall), plus signals such as freshness or popularity.
* **Segments**: Lucene (inside Elasticsearch and Solr) writes immutable index segments and merges them in the background — the same idea as LSM compaction.

This is the core of the "search" half of the primer's [web crawler](primer:solutions/system_design/web_crawler/README.md) and [Twitter search](primer:solutions/system_design/twitter/README.md) solutions.

## Row stores vs column stores

| | Row-oriented | Column-oriented |
|---|---|---|
| Layout | All columns of a row together | Each column stored separately |
| Best for | Transactions (OLTP): read/write whole rows by key | Analytics (OLAP): scan a few columns over billions of rows |
| Compression | Moderate | Excellent (similar values together) |
| Examples | PostgreSQL, MySQL | Amazon Redshift, Google BigQuery, ClickHouse |

The primer's [Pastebin](primer:solutions/system_design/pastebin/README.md) solution suggests Redshift or BigQuery for its analytics database for exactly this reason.

## Source(s) and further reading

* [B-tree](https://en.wikipedia.org/wiki/B-tree) — linked from the primer
* [Clustered and secondary indexes (MySQL InnoDB)](https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html) and [Database page layout (PostgreSQL)](https://www.postgresql.org/docs/current/storage-page-layout.html) — how two engines lay out rows and pages
* [Log-structured merge-tree](https://en.wikipedia.org/wiki/Log-structured_merge-tree)
* [Bigtable: A Distributed Storage System for Structured Data](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/chang06bigtable.pdf) — linked from the primer
* [RocksDB wiki](https://github.com/facebook/rocksdb/wiki)
* [Elasticsearch from the bottom up](https://www.elastic.co/blog/found-elasticsearch-from-the-bottom-up) — linked from the primer
* [Use the index, Luke!](https://use-the-index-luke.com/)
