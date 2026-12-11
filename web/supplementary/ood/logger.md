# Design a Logging Framework

## Constraints and assumptions

* What does the framework do?
    * Application code calls `logger.info("message", key=value)`; the framework filters by severity, formats the record and writes it to one or more destinations
* Which severity levels?
    * DEBUG < INFO < WARNING < ERROR < CRITICAL
* Which destinations (sinks)?
    * Console or any text stream, a file, and an in-memory buffer; new sinks must be easy to add
* Can different sinks receive different levels and formats?
    * Yes: for example everything at INFO as JSON to a file, only ERROR and above to the console as text
* Are loggers named?
    * Yes, with dotted names (`app.db`). A child inherits its level from the nearest ancestor that sets one and, by default, also sends records to its ancestors' sinks
* Is it used from many threads?
    * Yes. Lines must never interleave, and logging must not corrupt shared state
* Must logging be fast?
    * Calls below the logger's level must be nearly free, and slow sinks must be able to run off the caller's thread
* What if a slow sink cannot keep up?
    * The asynchronous sink drops records and counts them rather than blocking the application (a stated trade-off)

## Approach

Python's own `logging` module solves this problem, and its documentation is a good model. Interviewers ask it because it combines several patterns in a small space.

| Class | Responsibility |
|---|---|
| `Level` (`IntEnum`) | Ordered severities, comparable with `<` |
| `LogRecord` (frozen dataclass) | Everything about one event: logger name, level, message, timestamp, thread, structured context |
| `Formatter` (abstract) → `TextFormatter`, `JsonFormatter` | Turn a record into a line |
| `Sink` (abstract) → `StreamSink`, `FileSink`, `MemorySink` | Filter by the sink's own level, format, and write under a per-sink lock |
| `AsyncSink` | Wraps any sink; queues records for a background writer thread |
| `Logger` | Named source of records; holds subscribed sinks; filters by effective level; propagates to ancestors |
| `LoggerRegistry` | Returns one `Logger` per name and builds the parent chain |

**Patterns used**

* **Observer** — a `Logger` is the subject; sinks subscribe with `add_sink` and unsubscribe with `remove_sink`. The logger does not know whether a sink writes to a terminal, a file or a network service.
* **Strategy** — each sink is configured with a `Formatter`. Text for humans, JSON for log pipelines, without new sink classes.
* **Decorator** — `AsyncSink` *is a* `Sink` and *has a* `Sink`. It adds asynchronous delivery to any existing sink without changing it, and decorators can stack.
* **Producer–consumer** — application threads produce records into a bounded `queue.Queue`; one worker thread consumes them.
* **Registry instead of a Singleton** — `get_logger(name)` returns the same instance per name, but the registry itself is an ordinary object you can create fresh in a test. That keeps the convenience of "one logger per name" without global state baked into the class.
* **Template method** — `Sink.handle` fixes the algorithm (filter, format, lock, write); subclasses supply only `write`.

## Solution walkthrough

The code is in `logger.py`.

### From call to output

1. `db.info("connected", host="db1")` calls `Logger.log`.
2. **Early exit**: if the level is below the logger's `effective_level`, return immediately. No record is built and no line is formatted, so disabled DEBUG calls cost almost nothing. One caveat: arguments are evaluated before the call, so `log.debug(f"state={expensive()}")` still pays for `expensive()`. That is why Python's `logging` accepts `%`-style arguments and formats them only when the record will actually be written.
3. Build one immutable `LogRecord` with a timestamp, the current thread name and the keyword arguments as structured context.
4. Walk up the logger chain (`app.db` → `app` → `root`). For each logger, take a snapshot of its sink list under its lock, then call `sink.handle(record)` outside the lock. Stop early if a logger has `propagate = False`.
5. Each sink applies its own level, formats with its formatter, and writes while holding its own lock.

The snapshot in step 4 means a thread can add or remove sinks while another thread is logging, without "list changed size during iteration" errors and without holding a lock during slow I/O.

### Levels and hierarchy

`LoggerRegistry._get("app.db")` recursively creates `app` first, so the parent chain always exists. `effective_level` walks up the chain until it finds a logger with an explicit level; the root defaults to WARNING. The tests show it: `app.db` has no level of its own, so it inherits WARNING from root, then DEBUG once `app` is set to DEBUG.

Note there are two filters: the *logger's* level decides whether a record is created at all; each *sink's* level decides whether that sink writes it. In the test, `db.debug("connecting")` passes the logger (DEBUG) but neither sink (INFO and WARNING) writes it; `db.error(...)` reaches the `app` sink and propagates to the root sink.

### Thread safety

Each sink has a `threading.Lock` held around `write`, so two threads can never interleave halves of two lines in the same file. Logger sink lists and the registry have their own locks. Locks are held briefly and never nested in a different order, so there is no deadlock risk.

### Asynchronous delivery

File and network writes can block for milliseconds. `AsyncSink` reduces the caller's cost to a short lock plus one non-blocking `put_nowait` into a bounded queue; a daemon worker thread takes records off the queue and passes them to the wrapped sink.

* **Bounded queue:** an unbounded queue turns a slow disk into unbounded memory growth. When the queue is full, `handle` increments `dropped` instead of blocking. A different product might choose to block (never lose logs) — state which you pick and why.
* **`flush()`** calls `queue.join()`, which waits until the worker has called `task_done()` for every queued record — useful in tests and before shutdown.
* **`close()`** marks the sink closed, then enqueues a sentinel object; the worker exits when it sees it, and the inner sink is closed. `handle` checks the closed flag and puts the record under the same lock, so no record can be queued behind the sentinel where nobody would process it. After closing, records are counted as dropped, `flush()` returns at once, and a second `close()` does nothing.
* **Failing sinks:** if the inner sink raises (disk full, network error), the worker counts it in `errors` and carries on. Without that, the exception would end the worker thread, later records would pile up unprocessed, and the next `flush()` would wait forever.

The test starts eight threads that each log 200 records through an `AsyncSink`, then flushes and checks that exactly 1,600 well-formed lines arrived. A second test blocks the inner sink, floods a queue of size 2 and checks that `written + dropped == 10`. Further tests log after `close()`, and make the inner sink raise on one record and check that the records after it still arrive.


## Extensions

* **Log rotation:** a `RotatingFileSink` that switches files by size or date (Python's `logging.handlers` has both).
* **Network sinks:** ship records to a collector over HTTP or syslog, always wrapped in `AsyncSink` and with retries and batching.
* **Filters:** a `Filter` chain on loggers or sinks (drop health-check noise, redact secrets such as tokens and passwords before formatting).
* **Context propagation:** attach a request id to every record from the same request using `contextvars`, so logs from one request can be found together — the basis of the correlation ids discussed in [observability](supp:observability).
* **Sampling and rate limits:** log only 1 in N DEBUG records, or at most K identical errors per minute, to protect the pipeline during incidents — see [Design a Rate Limiter (Object-Oriented)](supp:ood/rate-limiter-lld).
* **Ring-buffer sink:** keep the last N records in memory and dump them only when an error occurs; a [circular array](supp:ood/circular-array) in overwrite mode does exactly this.
* **Configuration:** build loggers and sinks from a dict or file at start-up (like `logging.config.dictConfig`) instead of code.

## Source(s) and further reading

* [logging — Python documentation](https://docs.python.org/3/library/logging.html)
* [Logging HOWTO — Python documentation](https://docs.python.org/3/howto/logging.html)
* [QueueHandler — Python documentation](https://docs.python.org/3/library/logging.handlers.html#queuehandler)
* [queue — Python documentation](https://docs.python.org/3/library/queue.html)
* [Observer pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/observer)
* [Decorator pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/decorator)
