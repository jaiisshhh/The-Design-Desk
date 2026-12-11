# Real-Time Communication: Polling, Long Polling, WebSockets and SSE

[HTTP](#hypertext-transfer-protocol-http) is request/response: the client asks, the server answers. Chat, notifications, live scores, collaborative editing and ride tracking need the **server to push** data as soon as it exists. The primer touches on the cost of keeping "a large number of TCP connections open" ([TCP](#transmission-control-protocol-tcp)) and lists chat systems among its additional questions; this lesson covers the techniques and how to scale them.

## The options

### Short polling

The client asks every few seconds: "anything new?"

* Works everywhere; trivial to implement and cache.
* Wasteful (most responses are empty) and adds up to one polling interval of delay.

### Long polling

The client sends a request; the server **holds it open** until there is data or a timeout (e.g. 30 s), then responds; the client immediately sends the next request.

* Near-real-time over plain HTTP; works through most proxies.
* Each message costs a full request; reconnection gaps need care to avoid missing messages.

### Server-Sent Events (SSE)

The client opens one HTTP request with `Accept: text/event-stream`; the server answers with `Content-Type: text/event-stream` and keeps writing events to the open response.

* **One direction**: server → client. Client → server messages use normal HTTP requests.
* Built into browsers (`EventSource`) with **automatic reconnection**; if events carry an `id`, the browser sends the last one back in a `Last-Event-ID` header so the server can resume after it.
* Plain HTTP, so it works with existing infrastructure. A good fit for notifications, live feeds and progress updates.
* Limits: UTF-8 text only (binary data must be encoded), and over HTTP/1.1 browsers allow only about six connections per domain, shared across tabs — so serve SSE over HTTP/2, which multiplexes many streams on one connection.

### WebSockets

The client upgrades an HTTP connection (`Upgrade: websocket`, standardized in RFC 6455) into a persistent, **full-duplex** channel carrying small frames in both directions.

* Lowest overhead per message once connected; ideal for chat, multiplayer games and collaborative editing.
* Stateful connections complicate load balancing, deployments and scaling (below).
* Reconnection, heartbeats and message replay are your responsibility.

### Also relevant

* **Mobile push notifications** (Apple APNs, Google FCM) reach apps that are in the background or closed; open sockets do not survive that.
* **WebRTC** connects browsers peer-to-peer for audio, video and data; it still needs a server for signalling and relay servers when peers cannot connect directly.

```javascript
// Server-Sent Events: server -> client stream, reconnects automatically
const source = new EventSource('/notifications');
source.onmessage = (event) => render(JSON.parse(event.data));

// WebSocket: full duplex
const socket = new WebSocket('wss://chat.example.com/ws');
socket.onopen = () => socket.send(JSON.stringify({ type: 'join', room: 'general' }));
socket.onmessage = (event) => showMessage(JSON.parse(event.data));
```

| | Short polling | Long polling | SSE | WebSocket |
|---|---|---|---|---|
| Direction | Client pulls | Client pulls (server delays reply) | Server → client | Both ways |
| Latency | Up to the poll interval | Low | Low | Lowest |
| Overhead per message | Full request | Full request | Small | Very small |
| Infrastructure | Plain HTTP | Plain HTTP, long timeouts | Plain HTTP, streaming | Upgrade support, long-lived connections |
| Typical use | Infrequent status checks | Fallback, simple notifications | Feeds, notifications, dashboards | Chat, games, collaboration |

## Scaling persistent connections

```text
clients ══(WebSocket)══► gateway servers ──► connection registry (user → gateway)
                              ▲                          │
                              └──── pub/sub bus ◄──── chat / notification services
```

* **Connection gateways**: dedicated servers whose only job is holding connections. Each idle connection is cheap compared with an active request, but every one still consumes memory and a file descriptor, so capacity is planned in concurrent connections.
* **Load balancing**: the [load balancer](#load-balancer) must support long-lived connections (and the WebSocket upgrade for [layer 7](#layer-7-load-balancing) balancers). Spread new connections with least-connections; draining a server means asking its clients to reconnect elsewhere.
* **Connection registry / presence**: store which gateway holds each user's connection (e.g. in Redis) so backend services know where to deliver a message.
* **Pub/sub between gateways**: a message for a user connected to gateway 7 is published on a channel that gateway 7 subscribes to ([event-driven architecture](supp:event-driven-architecture)).
* **Heartbeats**: periodic ping/pong detects dead connections that TCP alone may not notice for a long time, and keeps idle connections from being closed by proxies.
* **Reconnects**: clients reconnect with [exponential backoff and jitter](supp:resilience-patterns) — otherwise a gateway restart causes a reconnect storm — and resume from the last message id they received.
* **Ordering and delivery**: give each conversation a sequence number; persist messages before acknowledging them; let clients fetch anything they missed while offline.

### Disadvantage(s): persistent connections

* Stateful servers are harder to deploy, autoscale and fail over than [stateless ones](#horizontal-scaling).
* Corporate proxies and mobile networks sometimes break long-lived connections; you need a fallback (long polling).
* Fan-out to large groups (a channel with 100,000 members) multiplies work; large rooms often use different delivery paths.

## Source(s) and further reading

* [RFC 6455: The WebSocket Protocol](https://www.rfc-editor.org/rfc/rfc6455)
* [Server-sent events (HTML Living Standard)](https://html.spec.whatwg.org/multipage/server-sent-events.html)
* [The WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API) [Server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events) and [EventSource](https://developer.mozilla.org/en-US/docs/Web/API/EventSource) (MDN)
* [The WhatsApp architecture Facebook bought for $19 billion](http://highscalability.com/blog/2014/2/26/the-whatsapp-architecture-facebook-bought-for-19-billion.html) — linked from the primer
* [Erlang at Facebook (chat)](http://www.erlang-factory.com/upload/presentations/31/EugeneLetuchy-ErlangatFacebook.pdf) — linked from the primer
