# Proxy Pattern

Proxy is a **structural** pattern: an object that stands in for another object, offers the same interface, and controls access to it. The client cannot tell the difference, but the proxy can delay creating the real object, check permissions, cache results, log calls or forward them to another machine.

## Intent

Provide a surrogate that decides when and how the real object is used. Common kinds:

* **Virtual proxy** — creates an expensive object only when it is first needed (this example).
* **Protection proxy** — checks the caller's rights before forwarding.
* **Remote proxy** — a local stand-in for an object elsewhere, like the client stubs generated for [RPC](#remote-procedure-call-rpc).
* **Caching or logging proxy** — remembers results or records calls.

## When to use it

* An object is expensive to create and may never be used.
* Access rules, caching or metrics must be added without changing the real class or its callers.
* Callers should talk to a remote service as if it were local.

## When not to use it

* Every call goes through an extra layer.
* Lazy loading moves the cost to first use, causing an unpredictable pause at a bad moment.
* Lazy initialisation needs a lock if several threads may trigger it.
* A remote proxy that hides the network invites chatty, slow call patterns; network calls fail and lag in ways local calls do not.
* If all you need is laziness on one attribute, `functools.cached_property` is simpler.

## How the example works

* `Image` (`image.py`) is the shared interface with `display()` and `get_file_name()`.
* `HighResolutionImage` (`high_resolution_image.py`) is the real subject. Its constructor "loads from disk" by sleeping two seconds and allocating a 10 MB `bytearray`.
* `ImageProxy` (`image_proxy.py`) implements the same interface but stores only the file name. `get_file_name()` answers without loading anything. `display()` creates the `HighResolutionImage` on the first call, reuses it afterwards, and delegates to it.
* `image_gallery_app_v1.py` creates three real images directly, paying about six seconds and 30 MB up front before anything is shown.
* `image_gallery_app_v2.py` creates three proxies instantly, loads each image on its first `display()`, and reuses the loaded images on the second round.

Points to note: v2 eventually displays every image, so the total cost is the same; the saving appears when only some images are ever viewed, as in a long scrolling gallery. Each proxy caches its own image, so two proxies for the same file load it twice — a shared cache keyed by file name would fix that. The lazy load is not thread-safe.

## In interviews

* Lazy-loading thumbnails and full images in a photo or video app.
* An access-control proxy that checks roles before a document is read or edited.
* A caching proxy in front of a slow downstream service; at system scale the same idea appears as a [reverse proxy](#reverse-proxy-web-server).
* **Common mistake:** a proxy that changes the interface (that is an adapter) or adds unrelated features (that is a decorator).

## Related patterns

* [Decorator](supp:lld-patterns/decorator) — same structure; a decorator adds behaviour and is stacked by the client, a proxy controls access and usually manages the real object's lifecycle.
* [Adapter](supp:lld-patterns/adapter) — gives the wrapped object a *different* interface; a proxy keeps the same one.
* [Facade](supp:lld-patterns/facade) — simplifies many objects behind a new interface, rather than standing in for one.

## Source(s) and further reading

* Gamma, Helm, Johnson and Vlissides, *Design Patterns: Elements of Reusable Object-Oriented Software* (Addison-Wesley, 1994) — "Proxy".
* [Proxy — Refactoring.Guru](https://refactoring.guru/design-patterns/proxy)
* [Proxy pattern — Wikipedia](https://en.wikipedia.org/wiki/Proxy_pattern)
