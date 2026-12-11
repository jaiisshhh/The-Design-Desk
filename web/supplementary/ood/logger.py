"""Design a Logging Framework.

* Logger is the subject; Sinks are observers that subscribe to it (Observer).
* Each sink has its own minimum level and a pluggable Formatter (Strategy).
* AsyncSink wraps any sink and moves the slow I/O to a background thread
  through a bounded queue.Queue (Decorator + producer-consumer).
* LoggerRegistry hands out one Logger per name, with dotted-name hierarchy and
  propagation to ancestors - a registry instead of a global Singleton.
"""
from __future__ import annotations

import io
import json
import os
import queue
import tempfile
import threading
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import IntEnum
from typing import Any, Optional, TextIO


class Level(IntEnum):
    DEBUG = 10
    INFO = 20
    WARNING = 30
    ERROR = 40
    CRITICAL = 50


@dataclass(frozen=True)
class LogRecord:
    logger_name: str
    level: Level
    message: str
    timestamp: float
    thread_name: str
    context: dict[str, Any] = field(default_factory=dict)


# ----- Strategy: formatting -------------------------------------------------------
class Formatter(ABC):
    @abstractmethod
    def format(self, record: LogRecord) -> str:
        """Render a record as one line of text."""


class TextFormatter(Formatter):
    def format(self, record: LogRecord) -> str:
        ctx = "".join(f" {k}={v}" for k, v in sorted(record.context.items()))
        return f"{record.level.name:<8} {record.logger_name}: {record.message}{ctx}"


class JsonFormatter(Formatter):
    def format(self, record: LogRecord) -> str:
        # Context first, so a caller's `level=` or `msg=` keyword cannot overwrite the real fields.
        return json.dumps({
            **record.context,
            "ts": record.timestamp, "level": record.level.name, "logger": record.logger_name,
            "msg": record.message, "thread": record.thread_name,
        }, sort_keys=True)


# ----- Observer: sinks ----------------------------------------------------------
class Sink(ABC):
    def __init__(self, level: Level = Level.DEBUG, formatter: Optional[Formatter] = None) -> None:
        self.level = level
        self.formatter = formatter or TextFormatter()
        self._lock = threading.Lock()     # one writer at a time per sink

    def handle(self, record: LogRecord) -> None:
        if record.level < self.level:
            return
        line = self.formatter.format(record)
        with self._lock:
            self.write(line)

    @abstractmethod
    def write(self, line: str) -> None:
        """Persist one formatted line. Called with the sink's lock held."""

    def flush(self) -> None:
        """Push buffered output to its destination (no-op by default)."""

    def close(self) -> None:
        self.flush()


class StreamSink(Sink):
    """Console or any text stream (sys.stderr, io.StringIO, ...)."""

    def __init__(self, stream: TextIO, level: Level = Level.DEBUG, formatter: Optional[Formatter] = None) -> None:
        super().__init__(level, formatter)
        self.stream = stream

    def write(self, line: str) -> None:
        self.stream.write(line + "\n")

    def flush(self) -> None:
        self.stream.flush()


class FileSink(Sink):
    def __init__(self, path: str, level: Level = Level.DEBUG, formatter: Optional[Formatter] = None) -> None:
        super().__init__(level, formatter)
        self._file = open(path, "a", encoding="utf-8")

    def write(self, line: str) -> None:
        self._file.write(line + "\n")

    def flush(self) -> None:
        self._file.flush()

    def close(self) -> None:
        self._file.close()


class MemorySink(Sink):
    """Keeps lines in a list; handy for tests and for an in-app 'recent logs' view."""

    def __init__(self, level: Level = Level.DEBUG, formatter: Optional[Formatter] = None) -> None:
        super().__init__(level, formatter)
        self.lines: list[str] = []

    def write(self, line: str) -> None:
        self.lines.append(line)


class AsyncSink(Sink):
    """Decorator: same interface as Sink, but hands records to a worker thread.

    Callers only pay for a non-blocking queue put. If the queue is full (or the
    sink is closed) we drop the record and count it, rather than blocking the
    application (a deliberate trade-off).
    """
    _STOP = object()

    def __init__(self, inner: Sink, max_queue: int = 10_000) -> None:
        super().__init__(inner.level, inner.formatter)
        self.inner = inner
        self.dropped = 0
        self.errors = 0               # records the inner sink failed to write
        self._closed = False
        self._queue: queue.Queue[Any] = queue.Queue(maxsize=max_queue)
        self._worker = threading.Thread(target=self._run, name="log-writer", daemon=True)
        self._worker.start()

    def handle(self, record: LogRecord) -> None:
        if record.level < self.level:
            return
        # The closed check and the put happen under one lock, so no record can be
        # queued behind the stop sentinel (where nobody would ever process it).
        with self._lock:
            if not self._closed:
                try:
                    self._queue.put_nowait(record)
                    return
                except queue.Full:
                    pass
            self.dropped += 1

    def write(self, line: str) -> None:
        # Not used by handle(), which queues records instead. Kept for the Sink
        # interface; a direct call takes the inner sink's lock like any writer.
        with self.inner._lock:
            self.inner.write(line)


    def _run(self) -> None:
        while True:
            item = self._queue.get()
            try:
                if item is self._STOP:
                    return
                self.inner.handle(item)
            except Exception:
                # A failing sink must not kill the worker: later records would pile
                # up unprocessed and flush() would wait forever.
                self.errors += 1      # only this thread writes `errors`
            finally:
                self._queue.task_done()

    def flush(self) -> None:
        if self._closed:
            return                    # close() already drained the queue
        self._queue.join()            # wait until the worker has handled everything queued
        self.inner.flush()

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return                # idempotent
            self._closed = True
        self._queue.put(self._STOP)   # queued after every accepted record
        self._worker.join()
        self.inner.close()


# ----- Subject: logger -----------------------------------------------------------
class Logger:
    def __init__(self, name: str, parent: Optional["Logger"] = None, level: Optional[Level] = None) -> None:
        self.name = name
        self.parent = parent
        self._level = level
        self.propagate = True
        self._sinks: list[Sink] = []
        self._sinks_lock = threading.Lock()

    @property
    def effective_level(self) -> Level:
        """Own level, else the nearest ancestor's, else WARNING at the root."""
        logger: Optional[Logger] = self
        while logger is not None:
            if logger._level is not None:
                return logger._level
            logger = logger.parent
        return Level.WARNING

    def set_level(self, level: Optional[Level]) -> None:
        self._level = level

    def add_sink(self, sink: Sink) -> None:          # subscribe
        with self._sinks_lock:
            self._sinks.append(sink)

    def remove_sink(self, sink: Sink) -> None:       # unsubscribe
        with self._sinks_lock:
            self._sinks.remove(sink)

    def log(self, level: Level, message: str, **context: Any) -> None:
        if level < self.effective_level:          # cheap early exit: nothing formatted
            return
        record = LogRecord(self.name, level, message, time.time(),
                           threading.current_thread().name, context)
        logger: Optional[Logger] = self
        while logger is not None:
            with logger._sinks_lock:
                sinks = list(logger._sinks)       # snapshot: notify without holding the lock
            for sink in sinks:
                sink.handle(record)
            logger = logger.parent if logger.propagate else None

    def debug(self, message: str, **context: Any) -> None:
        self.log(Level.DEBUG, message, **context)

    def info(self, message: str, **context: Any) -> None:
        self.log(Level.INFO, message, **context)

    def warning(self, message: str, **context: Any) -> None:
        self.log(Level.WARNING, message, **context)

    def error(self, message: str, **context: Any) -> None:
        self.log(Level.ERROR, message, **context)

    def critical(self, message: str, **context: Any) -> None:
        self.log(Level.CRITICAL, message, **context)


class LoggerRegistry:
    """One Logger per dotted name; 'app.db' is a child of 'app', which is a child of root."""

    def __init__(self) -> None:
        self.root = Logger("root", level=Level.WARNING)
        self._loggers: dict[str, Logger] = {}
        self._lock = threading.Lock()

    def get_logger(self, name: str) -> Logger:
        if not name or name == "root":
            return self.root
        with self._lock:
            return self._get(name)

    def _get(self, name: str) -> Logger:
        if name not in self._loggers:
            parent = self._get(name.rsplit(".", 1)[0]) if "." in name else self.root
            self._loggers[name] = Logger(name, parent)
        return self._loggers[name]


if __name__ == "__main__":
    registry = LoggerRegistry()
    root_sink = MemorySink(level=Level.WARNING)
    registry.root.add_sink(root_sink)

    app = registry.get_logger("app")
    db = registry.get_logger("app.db")
    assert registry.get_logger("app.db") is db and db.parent is app and app.parent is registry.root

    # Levels: inherited from the nearest ancestor that sets one
    assert db.effective_level is Level.WARNING
    app.set_level(Level.DEBUG)
    assert db.effective_level is Level.DEBUG
    app_sink = MemorySink(level=Level.INFO)
    app.add_sink(app_sink)

    db.debug("connecting")                       # passes logger level, below both sinks' levels
    db.info("connected", host="db1", port=5432)
    db.error("query failed", query_id=7)
    assert app_sink.lines == ["INFO     app.db: connected host=db1 port=5432",
                              "ERROR    app.db: query failed query_id=7"]
    assert root_sink.lines == ["ERROR    app.db: query failed query_id=7"]   # propagated up

    # Propagation can be switched off per logger
    db.propagate = False
    db.critical("disk full")
    assert len(app_sink.lines) == 2 and len(root_sink.lines) == 1
    db.propagate = True

    # Unsubscribe
    app.remove_sink(app_sink)
    app.error("after removal")
    assert len(app_sink.lines) == 2 and root_sink.lines[-1].endswith("after removal")

    # JSON formatter (Strategy) on a stream sink
    buffer = io.StringIO()
    api = registry.get_logger("api")
    api.set_level(Level.INFO)
    api.add_sink(StreamSink(buffer, formatter=JsonFormatter()))
    api.info("request", path="/users", status=200)
    payload = json.loads(buffer.getvalue())
    assert payload["msg"] == "request" and payload["status"] == 200 and payload["level"] == "INFO"

    # File sink
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "app.log")
        file_sink = FileSink(path, level=Level.ERROR)
        app.add_sink(file_sink)
        app.warning("not written to file")
        app.error("written to file")
        file_sink.close()
        app.remove_sink(file_sink)
        with open(path, encoding="utf-8") as f:
            assert f.read() == "ERROR    app: written to file\n"

    # AsyncSink: many threads log concurrently; nothing is lost or interleaved
    worker_logs = registry.get_logger("workers")
    worker_logs.set_level(Level.INFO)
    worker_logs.propagate = False
    memory = MemorySink()
    async_sink = AsyncSink(memory)
    worker_logs.add_sink(async_sink)

    def work(n: int) -> None:
        for i in range(200):
            worker_logs.info("tick", worker=n, i=i)

    threads = [threading.Thread(target=work, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    async_sink.flush()
    assert len(memory.lines) == 8 * 200 and async_sink.dropped == 0
    assert all(line.startswith("INFO     workers: tick i=") for line in memory.lines)
    async_sink.close()

    # A tiny queue drops instead of blocking the caller
    slow_inner = MemorySink()
    gate = threading.Event()
    original_write = slow_inner.write

    def blocked_write(line: str) -> None:
        gate.wait()
        original_write(line)

    slow_inner.write = blocked_write            # type: ignore[method-assign]
    tiny = AsyncSink(slow_inner, max_queue=2)
    noisy = Logger("noisy", level=Level.DEBUG)
    noisy.add_sink(tiny)
    for i in range(10):
        noisy.debug(f"m{i}")
    gate.set()
    tiny.flush()
    assert tiny.dropped > 0 and len(slow_inner.lines) + tiny.dropped == 10
    tiny.close()

    # After close: records are counted as dropped, flush returns, close is idempotent
    before = tiny.dropped
    noisy.debug("too late")
    tiny.flush()
    tiny.close()
    assert tiny.dropped == before + 1 and not tiny._worker.is_alive()

    # A sink that raises does not kill the worker; later records still arrive
    flaky = MemorySink()
    original_flaky_write = flaky.write

    def failing_write(line: str) -> None:
        if "boom" in line:
            raise OSError("disk error")
        original_flaky_write(line)

    flaky.write = failing_write                 # type: ignore[method-assign]
    guarded = AsyncSink(flaky)
    for msg in ("one", "boom", "three"):
        guarded.handle(LogRecord("t", Level.INFO, msg, 0.0, "main"))
    guarded.flush()                             # would hang forever if the worker had died
    assert guarded.errors == 1 and [l.split()[-1] for l in flaky.lines] == ["one", "three"]
    guarded.close()

    # Caller context cannot overwrite the record's own fields in JSON
    line = JsonFormatter().format(LogRecord("x", Level.ERROR, "real", 0.0, "main", {"level": "DEBUG"}))
    assert json.loads(line)["level"] == "ERROR"


    print("logger: all assertions passed")
