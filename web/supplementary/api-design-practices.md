# API Design in Practice: Pagination, Versioning, gRPC and GraphQL

The primer compares [RPC](#remote-procedure-call-rpc) and [REST](#representational-state-transfer-rest) and lists REST's weaknesses: awkward non-hierarchical queries, multiple round trips for nested resources, and payloads that grow as fields are added. This lesson covers the practical details that come up when you design an API in an interview — status codes, pagination, versioning, concurrency, long-running operations — and how gRPC and GraphQL address REST's weaknesses.

## Status codes worth knowing

| Code | Meaning | Typical use |
|---|---|---|
| 200 OK | Success with a body | Reads, updates returning the resource |
| 201 Created | Resource created | `POST /pastes` (include a `Location` header) |
| 202 Accepted | Work queued, not done yet | Long-running jobs (see below) |
| 204 No Content | Success, no body | `DELETE` |
| 304 Not Modified | Client's cached copy is current | Conditional `GET` with `If-None-Match` |
| 400 Bad Request | Malformed input | Validation failures |
| 401 Unauthorized | Not authenticated | Missing/invalid credentials |
| 403 Forbidden | Authenticated but not allowed | Accessing someone else's resource |
| 404 Not Found | No such resource | — |
| 409 Conflict | State conflict | Duplicate unique key |
| 412 Precondition Failed | `If-Match` version check failed | Optimistic concurrency |
| 429 Too Many Requests | Rate limited | See [rate limiting](supp:rate-limiting) |
| 500 / 503 | Server error / unavailable | 503 for overload and [back pressure](#back-pressure) |

## Pagination

Never return an unbounded list.

**Offset pagination** — `GET /pastes?limit=20&offset=40`

* Simple; lets users jump to page N.
* Slow for deep pages: the database still reads and discards all skipped rows.
* Inconsistent when data changes: inserts shift items between pages (duplicates or gaps).

**Cursor (keyset) pagination** — `GET /pastes?limit=20&cursor=eyJ0IjoiMjAyNi0xMi0xMVQx…`

The cursor encodes the sort key of the last item returned. The next page starts strictly after it:

```sql
SELECT id, title, created_at
FROM pastes
WHERE (created_at, id) < (:last_created_at, :last_id)   -- the decoded cursor
ORDER BY created_at DESC, id DESC
LIMIT 20;
```

* With an index on `(created_at, id)`, the database seeks straight to the cursor position, so every page is equally fast ([use good indices](#use-good-indices)). The row-value comparison shown works in PostgreSQL, MySQL and SQLite; elsewhere expand it to `created_at < :t OR (created_at = :t AND id < :id)`.
* Stable under inserts; the natural choice for feeds and timelines.
* Cannot jump to an arbitrary page. Include a unique tiebreaker (`id`) in the sort.
* Make cursors **opaque** (e.g. base64-encoded JSON) so clients do not depend on their format.

## Filtering, sorting and partial responses

* Filter and sort through query parameters: `?status=active&sort=-created_at`.
* Let clients request only the fields they need (`?fields=id,title`) — a direct answer to REST's payload-bloat problem.
* Offer **batch** endpoints (`POST /users:batchGet`) to cut round trips.

## Versioning and evolution

* Prefer **additive, backward-compatible changes**: new optional fields and new endpoints. Clients must ignore fields they do not understand.
* When a breaking change is unavoidable, version the API: in the path (`/v2/pastes`, most common and visible), in a header, or in the media type.
* Publish a deprecation policy and support old versions for a defined period.

## Concurrency and caching with HTTP

* **ETags**: the server returns `ETag: "v7"`. A client updating the resource sends `If-Match: "v7"`; if someone else changed it meanwhile, the server replies **412** instead of silently overwriting — optimistic concurrency.
* The same ETag enables cheap revalidation: `If-None-Match: "v7"` → **304 Not Modified**, saving bandwidth ([client caching](#client-caching)).
* Make `POST` endpoints that create or charge something retry-safe with **idempotency keys** ([distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).

## Long-running operations

For work that takes seconds or minutes (video transcoding, report generation), respond **202 Accepted** with a status resource, and do the work [asynchronously](#asynchronism):

```text
POST /reports            → 202 Accepted, Location: /operations/123
GET  /operations/123     → {"status": "running", "progress": 0.4}
GET  /operations/123     → {"status": "done", "result": "/reports/987"}
```

Or notify the client with a webhook or a [server-sent event](supp:real-time-communication).

## gRPC

gRPC is an RPC framework from Google: services are defined in **Protocol Buffers**, client and server code is generated, and calls run over **HTTP/2**.

```protobuf
syntax = "proto3";

service PasteService {
  rpc CreatePaste (CreatePasteRequest) returns (Paste);
  rpc GetPaste (GetPasteRequest) returns (Paste);
}

message CreatePasteRequest {
  string content = 1;
  int32 expiration_minutes = 2;
}

message GetPasteRequest {
  string shortlink = 1;
}

message Paste {
  string shortlink = 1;
  string content = 2;
  int64 created_at = 3;
}
```

* Compact binary encoding, strict schemas, generated clients in many languages.
* Four call types: unary, server streaming, client streaming and bidirectional streaming.
* Deadlines and cancellation propagate across calls.
* Browsers need a proxy (gRPC-Web); payloads are not human-readable. Best for internal service-to-service calls, matching the primer's advice that RPC suits internal communication.

## GraphQL

A single endpoint where the client describes exactly the data it needs, possibly across related resources:

```graphql
query {
  paste(shortlink: "a1b2c3d") {
    title
    createdAt
    author { name }
    comments(first: 5) { text author { name } }
  }
}
```

* Solves **over-fetching** and **multiple round trips** — the REST disadvantages the primer lists — and suits mobile clients and varied front ends.
* Costs: HTTP caching is harder (one URL, usually `POST`); a naive server triggers the **N+1 query problem** — one query for the comments, then one more per comment to load its author — unless it batches those loads (the DataLoader pattern); arbitrary queries need depth and cost limits to prevent abuse.

| | REST | gRPC | GraphQL |
|---|---|---|---|
| Contract | Resources + HTTP verbs (OpenAPI optional) | `.proto` schema, generated code | GraphQL schema |
| Transport / format | HTTP, usually JSON | HTTP/2, binary Protobuf | HTTP, JSON |
| Strengths | Simple, cacheable, universal | Fast, typed, streaming | Flexible queries, fewer round trips |
| Weaknesses | Over/under-fetching | Browser support, debugging | Caching, query cost control |
| Common use | Public APIs | Internal microservices | Client-facing aggregation layers |

## Source(s) and further reading

* [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110)
* [Google API design guide](https://cloud.google.com/apis/design)
* [Microsoft REST API guidelines](https://github.com/microsoft/api-guidelines)
* [We need tool support for keyset pagination (Use the Index, Luke)](https://use-the-index-luke.com/no-offset)
* [Introduction to gRPC](https://grpc.io/docs/what-is-grpc/introduction/)
* [Introduction to GraphQL](https://graphql.org/learn/)
* [Do you really know why you prefer REST over RPC?](https://apihandyman.io/do-you-really-know-why-you-prefer-rest-over-rpc/) — linked from the primer
