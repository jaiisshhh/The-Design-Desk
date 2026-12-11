# Blob and Object Storage

Several of the primer's solutions store data in "a managed **Object Store** such as Amazon S3": paste contents in [Pastebin](primer:solutions/system_design/pastebin/README.md), static content and user files in [scaling on AWS](primer:solutions/system_design/scaling_aws/README.md). The primer also links to the Google File System and HDFS papers and to Facebook's photo storage paper. This lesson explains what object storage is, how to use it well, and how large file systems keep data durable.

## File, block and object storage

| | Block storage | File storage | Object storage |
|---|---|---|---|
| Abstraction | Raw disk volumes | Hierarchical files and directories | Flat namespace of objects in buckets, addressed by key |
| Access | Usually mounted by one server (database disks) | Mounted by many servers (NFS, SMB) | HTTP API (`PUT`, `GET`, `DELETE`) |
| Updates | Any byte in place | Any byte in place | Usually replace the whole object |
| Scale | One volume | Large | Practically unlimited |
| Examples | EBS, local SSD | EFS, NFS appliances | Amazon S3, Google Cloud Storage, Azure Blob Storage |

Object stores are built for very high durability: Amazon S3 is designed for 99.999999999% ("eleven nines") durability, and since December 2020 S3 gives strong read-after-write consistency for object operations: a `GET` or `LIST` after a successful `PUT` or `DELETE` sees the change. (Bucket configuration changes are still eventually consistent.)

## Design pattern: metadata in a database, bytes in the object store

```text
client ──► API server ──► SQL / NoSQL: paste id, owner, size, object key, created_at
                     └──► object store: s3://pastes/2026/12/11/a1b2c3d
```

* Databases are poor at storing large blobs (the primer's [SQL tuning](#sql-tuning) advice: "avoid storing large BLOBS, store the location of where to get the object instead").
* Keep searchable metadata in the database and the payload in the object store.

## Upload and download directly

Streaming gigabytes through application servers wastes their bandwidth and memory. Instead:

1. The client asks the API for permission to upload.
2. The API checks authorization and returns a **pre-signed URL** — a URL signed with the API's credentials that allows one specific operation (here a `PUT` to one specific key) until it expires. Anyone holding the URL can use it until then, so keep expiry times short.
3. The client uploads directly to the object store.
4. The object store (or the client) notifies the API that the upload finished; the API records the metadata.

Downloads work the same way with pre-signed `GET` URLs, or through a [CDN](#content-delivery-network) for public content.

**Large files** use **multipart / resumable uploads**: split the file into parts, upload them in parallel and retry only failed parts. (S3, for example, requires parts of at least 5 MiB except the last, and allows up to 10,000 parts.)

## Processing pipeline for media

```text
upload ──► object store ──► event / queue ──► workers: thumbnails, transcodes, virus scan
                                                   └──► variants back to the object store ──► CDN
```

This is the primer's [asynchronism](#asynchronism) pattern: the user is not blocked while expensive processing runs in [task queues](#task-queues).

## Storage classes and lifecycle

* Move objects automatically from **hot** to **infrequent-access** to **archive** tiers as they age (lifecycle rules), and delete expired data — the same idea as expiring pastes.
* Archive tiers are cheap to store but slow and costly to read.

## Deduplication and chunking

File-sync services (the primer's "Design a file sync service like Dropbox" additional question) split files into **chunks**, identify each chunk by a **hash of its content**, and upload only chunks the server does not already have. Benefits: deduplication across users, and only changed chunks are sent when a file is edited.

## How durability is achieved

* **Replication**: GFS stored each 64 MB chunk on three servers by default; HDFS uses 128 MB blocks with three replicas by default. Simple, but 3× storage.
* **Erasure coding**: split data into *k* data fragments plus *m* parity fragments; any *k* of the *k + m* rebuild the data. A Reed-Solomon (6, 3) code tolerates three lost fragments with only 1.5× storage overhead, at the cost of more CPU and network during reconstruction. Erasure coding is widely used for large data sets (HDFS, for example, has supported it since Hadoop 3).
* **Checksums** on every fragment detect silent corruption; background scrubbing repairs it.
* **Versioning and object lock** protect against accidental deletes and overwrites.

## Many small files

File systems and object stores pay a per-object metadata cost. Facebook's photo storage paper (Haystack) describes packing many small photos into large files with an in-memory index so a photo can be read with a single disk operation — useful context for "design Instagram" style questions.

### Disadvantage(s): object storage

* Higher latency than local disks; not suited to databases or frequently modified small records.
* Objects generally cannot be updated in place; edits mean rewriting the object. (Some services add exceptions, such as Azure's append and page blobs.)
* Listing and renaming large numbers of keys can be slow; design key names for your access patterns.
* Egress (download) costs can dominate; serve popular content through a CDN.

## Source(s) and further reading

* [The Google File System](http://static.googleusercontent.com/media/research.google.com/zh-CN/us/archive/gfs-sosp2003.pdf) — linked from the primer
* [HDFS architecture](http://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/HdfsDesign.html) — linked from the primer
* [Finding a needle in Haystack: Facebook's photo storage](https://www.usenix.org/legacy/event/osdi10/tech/full_papers/Beaver.pdf) — linked from the primer
* [Amazon S3 strong consistency](https://aws.amazon.com/s3/consistency/) and [the S3 data consistency model (S3 user guide)](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html)
* [HDFS erasure coding](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/HDFSErasureCoding.html)
* [Uploading and copying objects using multipart upload (Amazon S3)](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html)
* [Erasure code](https://en.wikipedia.org/wiki/Erasure_code)
