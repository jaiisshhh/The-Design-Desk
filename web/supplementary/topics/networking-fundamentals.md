# Networking Fundamentals: OSI, IP, TCP and UDP

The primer's [communication](#communication) section shows the OSI model as a picture and then summarizes [TCP](#transmission-control-protocol-tcp) and [UDP](#user-datagram-protocol-udp) in a few paragraphs each: TCP is reliable and ordered, UDP is fast and unreliable. That is the right conclusion, but interviews and real outages are about the *mechanisms* behind it: why a new connection is slow, why a server runs out of ports, why one lost packet stalls a whole HTTP/2 connection, and why a 1 Gbps link can deliver only a few megabits per second. This lesson builds that understanding from the bottom up.

It does not repeat the end-to-end page load (DNS, TCP, TLS, HTTP, CDN, rendering), which is covered in [What happens when you type a URL](supp:lessons-extra/url-to-page). HTTP itself is covered in [HTTP versions and HTTPS](supp:topics/http-and-https) and name resolution in [DNS in depth](supp:topics/dns-in-depth).

## Layered models

Networking is split into layers so that each one solves one problem and relies on the layer below it. An application that writes bytes to a TCP socket does not care whether they travel over Wi-Fi or fiber, and a router forwarding IP packets does not care whether they carry a web page or a video call.

### The OSI and TCP/IP models side by side

The **OSI model** has seven layers and is mostly a teaching vocabulary. The internet actually runs on the simpler **TCP/IP model** (four layers, described in RFC 1122). People still say "layer 4 load balancer" or "layer 7 firewall" using OSI numbers.

| OSI layer | TCP/IP layer | What it adds | Unit | Real protocols and devices |
|---|---|---|---|---|
| 7 Application | Application | The meaning of the data: requests, responses, records | Message | HTTP, DNS, SMTP, SSH, gRPC |
| 6 Presentation | Application | Encoding, compression, encryption | — | TLS (in practice), JSON, Protobuf, gzip |
| 5 Session | Application | Long-lived dialogues, resumption | — | TLS sessions, RPC sessions (rarely a separate layer today) |
| 4 Transport | Transport | Process-to-process delivery via **ports**; optionally reliability, ordering, flow and congestion control | Segment (TCP) / datagram (UDP) | TCP, UDP, QUIC (built on UDP) |
| 3 Network | Internet | Host-to-host delivery across networks via **IP addresses** and routing | Packet | IPv4, IPv6, ICMP; routers |
| 2 Data link | Link | Delivery between neighbors on one link via **MAC addresses**; per-hop error detection | Frame | Ethernet, Wi-Fi (802.11), ARP; switches |
| 1 Physical | Link | Bits as signals on a medium | Bit | Copper, fiber, radio |

The primer's [layer 4 vs layer 7 load balancing](#layer-4-load-balancing) maps directly onto this table: a layer 4 device sees only addresses and ports; a layer 7 device parses the HTTP message. Layers 5 and 6 are fuzzy (TLS gets called layer 6 or "between 4 and 7"), so describe what a protocol does rather than arguing about its number.

### Encapsulation

Each layer wraps the data from the layer above in its own header, like envelopes inside envelopes. The receiver unwraps them in reverse order.

```text
Application   [ HTTP request: "GET /products/42 ..." ]
Transport     [ TCP header 20+ B | HTTP request             ]            = segment
Network       [ IPv4 header 20+ B | TCP header | HTTP request ]          = packet
Link          [ Ethernet 14 B | IP header | TCP header | data | FCS 4 B ] = frame
```

Routers rebuild the link-layer frame at every hop but leave the IP packet (apart from fields such as the TTL) and its contents untouched. Headers cost space: a standard Ethernet frame carries at most 1,500 bytes of IP packet (the **MTU**), so after 20 bytes of IPv4 header and 20 bytes of TCP header, each segment carries at most 1,460 bytes of application data (the **MSS**; 1,440 with IPv6's 40-byte header). Packets larger than the path's smallest MTU must be fragmented or dropped, which is why tunnels and VPNs that add headers sometimes cause mysterious hangs on large transfers.

## IP addressing

### IPv4, IPv6 and CIDR

An **IPv4** address is 32 bits, written as four bytes (`192.0.2.10`), so there are about 4.3 billion of them, far fewer than devices on the internet. An **IPv6** address is 128 bits, written in hex groups (`2001:db8::10`), which removes the scarcity problem. Most large systems run both ("dual stack").

**CIDR notation** writes a network as an address plus the number of fixed leading bits: `10.0.0.0/16` fixes 16 bits and leaves 16 for hosts, so it holds 2^16 = 65,536 addresses; a `/24` holds 256. Cloud networks are planned this way: a VPC might be a `/16`, split into `/24` subnets per availability zone. Avoid ranges that overlap networks you may later connect to (other VPCs, offices), because overlapping ranges cannot be routed to each other without translation.

### Private ranges and NAT

RFC 1918 reserves three IPv4 ranges for private networks that are never routed on the public internet: `10.0.0.0/8`, `172.16.0.0/12` and `192.168.0.0/16`. Your laptop at home and most servers inside a data center use these.

**Network address translation (NAT)** lets many private hosts share one public address. When a private host opens a connection, the NAT device rewrites the source address and port to its own public address and a port it picks, and remembers the mapping so it can rewrite replies on the way back.

```diagram
{
  "title": "Private servers reaching the internet through NAT",
  "nodes": [
    { "id": "a", "type": "service", "label": "App 10.0.1.5", "x": 0, "y": 1 },
    { "id": "b", "type": "service", "label": "App 10.0.1.6", "x": 0, "y": 3 },
    { "id": "w", "type": "worker", "label": "Worker 10.0.2.9", "x": 0, "y": 5 },
    { "id": "nat", "type": "lb", "label": "NAT gateway", "x": 3, "y": 3 },
    { "id": "api", "type": "external", "label": "Payment API", "x": 6, "y": 2 },
    { "id": "pkg", "type": "external", "label": "Package mirror", "x": 6, "y": 4 }
  ],
  "edges": [
    { "from": "a", "to": "nat" },
    { "from": "b", "to": "nat" },
    { "from": "w", "to": "nat" },
    { "from": "nat", "to": "api", "label": "one public IP" },
    { "from": "nat", "to": "pkg", "label": "one public IP" }
  ]
}
```

Consequences that matter in designs:

* **No inbound connections by default.** Outsiders cannot start a connection to a host behind NAT, so peer-to-peer systems (WebRTC) need hole punching and relays, and public servers sit behind a load balancer with a public address.
* **Mappings expire.** NAT devices drop idle mappings (UDP ones often within minutes), so long-lived but quiet connections need keepalives.
* **Port exhaustion.** One public address has at most about 64,000 source ports per destination address and port (managed gateways often allow fewer). Thousands of workers calling one third-party API through one NAT gateway can run out. Fixes: more public addresses, connection reuse, or pooling.

### Ports and sockets

An IP address identifies a host; a **port** (16 bits, 0–65,535) identifies a process on it. Servers listen on well-known ports (443 for HTTPS, 53 for DNS, 5432 for PostgreSQL). Clients use a temporary **ephemeral port** from a range chosen by the OS (Linux defaults to 32768–60999, about 28,000 ports).

A TCP connection is identified by the **5-tuple** (protocol, source IP, source port, destination IP, destination port). That is why one server port can handle millions of connections (each client brings a different source address or port), and also why one client can open only about 28,000 simultaneous connections to a single destination IP and port on default Linux settings. A **socket** is the operating system object an application uses to send and receive on one such endpoint or connection.

## TCP in depth

TCP (RFC 9293) turns IP's unreliable, unordered packet delivery into a reliable, ordered **byte stream** between two sockets.

### The three-way handshake

1. Client → server: `SYN` with a random **initial sequence number** (ISN), say *x*.
2. Server → client: `SYN-ACK` with its own ISN *y* and an acknowledgement of *x + 1*.
3. Client → server: `ACK` of *y + 1*. Data can follow immediately.

The handshake synchronizes both directions' sequence numbers and costs **one round trip (RTT)** before any data moves. On a 100 ms path, that is 100 ms per new connection before TLS even starts, which is the main reason clients reuse connections (keep-alive, connection pools).

### Sequence numbers, ACKs and retransmission

Every byte in each direction has a sequence number. The receiver sends **cumulative ACKs**: "I have everything up to byte N; send N next." Optional **selective acknowledgements** (SACK) also report later blocks that arrived, so the sender resends only what is missing.

The sender keeps unacknowledged data in a buffer and resends it in two situations:

* **Timeout.** If no ACK arrives within the retransmission timeout (RTO), computed from measured RTT and its variance (RFC 6298), the segment is resent and the timeout doubles (exponential backoff). After repeated failures the connection is aborted, as the primer notes.
* **Fast retransmit.** Three duplicate ACKs for the same byte suggest a single lost segment while later ones got through, so the sender resends it without waiting for the timer.

### Flow control vs congestion control

Both limit how much unacknowledged data the sender may have in flight, but they protect different things:

| | Flow control | Congestion control |
|---|---|---|
| Protects | The **receiver's** buffer | The **network** between the hosts |
| Signal | Receive window (`rwnd`) advertised in every ACK | Inferred from loss (and, in some algorithms, rising delay or ECN marks) |
| State | Set by the receiver | A congestion window (`cwnd`) kept by the sender |
| Example problem it solves | A fast server overwhelming a slow mobile app | Thousands of flows overloading a shared router |

The sender may have at most **min(rwnd, cwnd)** bytes unacknowledged.

**Slow start.** A new connection does not know the network's capacity, so `cwnd` starts small, typically 10 segments (about 14 KB; RFC 6928), and roughly **doubles every RTT** as ACKs arrive. When it passes the slow-start threshold, the sender switches to **congestion avoidance** and grows more slowly. On a loss detected by duplicate ACKs it cuts the window and continues there; after a retransmission timeout it drops back to one segment and slow-starts again (RFC 5681 describes the classic additive-increase, multiplicative-decrease scheme; Linux uses CUBIC by default, and Google's BBR models bandwidth and RTT instead of reacting to loss). Slow start is why a fresh connection cannot use a fast link immediately, and why short transfers are dominated by round trips, not bandwidth.

### Teardown and TIME_WAIT

Each direction is closed separately: one side sends `FIN`, the other ACKs it, then sends its own `FIN` when it is done, which is ACKed in turn. A `RST` aborts a connection immediately, for example when a process crashes or a port has no listener.

The side that closes first enters **TIME_WAIT** and keeps the connection's 5-tuple reserved for twice the maximum segment lifetime (2×MSL; the RFC suggests an MSL of 2 minutes, but Linux uses a fixed 60 seconds). This ensures delayed packets from the old connection are not mistaken for a new one with the same 5-tuple, and lets it resend the final ACK if that is lost. The cost: a client that opens and closes many short connections to one server accumulates thousands of sockets in TIME_WAIT and can exhaust its ephemeral ports. The real fix is **connection reuse** (HTTP keep-alive, database and RPC connection pools); kernel options such as Linux's `tcp_tw_reuse` are a mitigation.

### Head-of-line blocking

TCP delivers bytes strictly in order. If segment 5 is lost, segments 6–20 may already sit in the receiver's buffer, but the application cannot read any of them until segment 5 is retransmitted, which costs at least one more RTT. This is **head-of-line (HOL) blocking**. It hurts most when one TCP connection carries many independent streams, as HTTP/2 does: a single lost packet stalls every request on the connection. QUIC (under HTTP/3) solves it by giving each stream its own ordering; see [HTTP versions and HTTPS](supp:topics/http-and-https).

## UDP and when to use it

UDP (RFC 768) adds almost nothing to IP: an 8-byte header with source port, destination port, length and checksum. There is no handshake, no ordering, no retransmission and no congestion control. Each `send` produces one datagram that arrives once, not at all, or occasionally duplicated or out of order.

| Choose UDP when | Example |
|---|---|
| A short request/response fits in one datagram, so a handshake would double the cost | DNS lookups, NTP |
| Late data is worthless | Voice and video calls (RTP/WebRTC), multiplayer game state |
| You want your own reliability and congestion control | QUIC (HTTP/3) |
| Fire-and-forget is acceptable | Metrics such as StatsD, log shipping where loss is tolerable |
| You need broadcast or multicast | DHCP, service announcements on a LAN |

If you build on UDP you inherit TCP's jobs: sequence numbers to detect loss and reordering, retransmission where needed, keeping datagrams below the path MTU (QUIC assumes at least 1,200 bytes), and **congestion control** so you do not flood the network (RFC 8085 gives guidelines). UDP servers can also be abused for **amplification attacks**, because source addresses can be spoofed and a small request can trigger a large reply; this is one reason DNS servers rate-limit responses.

## Checksums: what they catch and what they miss

IPv4 headers, TCP segments and UDP datagrams each carry a **16-bit ones' complement checksum**. For TCP and UDP it covers the header, the data and a "pseudo-header" of source and destination IP addresses, so a packet delivered to the wrong host is also rejected. The UDP checksum is optional in IPv4 (zero means "not computed") but required in IPv6.

What it catches: any single-bit error, and most short bursts of errors.

What it misses:

* **Reordered 16-bit words.** Addition is commutative, so swapping two aligned 16-bit chunks leaves the sum unchanged.
* **Errors that cancel out.** A bit flipped from 0 to 1 in one word and from 1 to 0 in the same position of another word gives the same sum. For uniformly random corruption about 1 in 65,536 bad packets would pass a 16-bit check; on real traffic, measurements (Stone and Partridge, SIGCOMM 2000) found it does worse.
* **Corruption outside the wire.** Ethernet adds a stronger CRC-32, but it is checked and recomputed at every hop, so a router or NIC with bad memory can corrupt a packet *between* checks and produce a valid new CRC. Bugs in your own code, disks and caches are not covered at all.
* **Deliberate tampering.** Anyone can recompute a checksum. Only cryptographic integrity (the MAC in TLS's authenticated encryption) detects malicious changes.

This is the **end-to-end argument** (Saltzer, Reed and Clark): only the endpoints can fully verify that data arrived correct, so lower layers can only improve performance, not guarantee correctness. Storage and streaming systems therefore add their own end-to-end checks: HDFS stores CRC checksums for data blocks and verifies them on read, Kafka record batches carry a CRC32C, and object stores such as Amazon S3 accept a checksum with an upload and reject the object if it does not match. Use a CRC (fast, good at random errors) to detect accidental corruption, a cryptographic hash such as SHA-256 to deduplicate content or to check data against a digest from a trusted source, and an HMAC or digital signature when an attacker could also change the stored checksum.

## Latency, throughput and bandwidth

The primer's [latency vs throughput](#latency-vs-throughput) section defines the first two; networking adds a third term:

* **Bandwidth**: the maximum rate a link can carry (for example 1 Gbps). A property of the pipe.
* **Throughput**: the rate you actually achieve, limited by the slowest link, the windows above, losses and protocol overhead.
* **Latency**: how long one bit or message takes to arrive, made up of propagation (distance; light in fiber covers roughly 200 km per millisecond), transmission (size / bandwidth), queuing and processing. RTT is the round trip.

### The bandwidth-delay product

To keep a pipe full, a sender must have **bandwidth × RTT** bytes in flight before the first ACK returns. For a 1 Gbps link with a 100 ms RTT:

```text
BDP = 1,000,000,000 bit/s × 0.1 s = 100,000,000 bits = 12.5 MB in flight
```

Two consequences:

1. **Windows cap throughput.** TCP's original window field is 16 bits, so at most 65,535 bytes could be in flight. Without the window-scaling option (RFC 7323), throughput is limited to 65,535 B / 0.1 s ≈ 655 KB/s ≈ 5.2 Mbps, about 0.5% of the link. Modern stacks scale windows automatically, but small socket buffers, proxies or misconfigured kernels still cause this.
2. **Slow start costs round trips.** Growing `cwnd` from about 14.6 KB (10 × 1,460 B) to 12.5 MB needs about 856× growth, which is log2(856) ≈ 10 doublings: roughly **10 RTTs = 1 second** before the connection runs at full speed, assuming no loss. A 100 KB API response finishes long before that, so its transfer time is set by RTTs, not bandwidth.

So moving servers closer to users and reusing warm connections often help more than buying bandwidth; the primer's [latency numbers](#latency-numbers-every-programmer-should-know) put a data center round trip at about 0.5 ms and a transatlantic one at about 150 ms.

### Disadvantage(s): TCP's guarantees

* Handshakes and slow start add round trips to every new connection.
* In-order delivery causes head-of-line blocking for multiplexed protocols.
* Each open connection costs kernel memory and a file descriptor, and closed ones linger in TIME_WAIT; at scale this needs pooling and tuning.
* TCP lives in the operating system kernel, so improving it requires OS upgrades; this is one reason QUIC was built in user space on top of UDP.

## In an interview

* For each arrow you draw, be ready to say what crosses it: TCP or UDP, which port, and whether the connection is reused.
* Count round trips on latency-sensitive paths and remove them with pooling, keep-alive or edge termination.
* Name connection limits as scaling bottlenecks: ephemeral ports, NAT gateway ports, TIME_WAIT, and memory per connection when holding millions of them ([real-time communication](supp:real-time-communication)).
* Justify UDP precisely ("late data is useless", or "we implement our own transport"), not just "UDP is faster".
* Verify data integrity end to end with stored checksums instead of trusting TCP's.
* Use the bandwidth-delay product to explain slow cross-region bulk copies and why parallel streams or larger windows help.

## Source(s) and further reading

* Jonathan Stone and Craig Partridge, "When the CRC and TCP Checksum Disagree", ACM SIGCOMM 2000
* [RFC 9293: Transmission Control Protocol (TCP)](https://www.rfc-editor.org/rfc/rfc9293)
* [RFC 768: User Datagram Protocol](https://www.rfc-editor.org/rfc/rfc768)
* [RFC 1122: Requirements for Internet Hosts](https://www.rfc-editor.org/rfc/rfc1122)
* [RFC 1918: Address Allocation for Private Internets](https://www.rfc-editor.org/rfc/rfc1918)
* [RFC 5681: TCP Congestion Control](https://www.rfc-editor.org/rfc/rfc5681), [RFC 6298: Computing TCP's Retransmission Timer](https://www.rfc-editor.org/rfc/rfc6298), [RFC 6928: Increasing TCP's Initial Window](https://www.rfc-editor.org/rfc/rfc6928) and [RFC 7323: TCP Extensions for High Performance](https://www.rfc-editor.org/rfc/rfc7323)
* [RFC 8085: UDP Usage Guidelines](https://www.rfc-editor.org/rfc/rfc8085)
* [End-to-end arguments in system design (Saltzer, Reed and Clark)](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.pdf)
* [OSI model (Wikipedia)](https://en.wikipedia.org/wiki/OSI_model) and [Bandwidth-delay product (Wikipedia)](https://en.wikipedia.org/wiki/Bandwidth-delay_product)
* [High Performance Browser Networking: Building blocks of TCP (Ilya Grigorik)](https://hpbn.co/building-blocks-of-tcp/)
* [AlgoMaster: OSI Model](https://algomaster.io/learn/system-design/osi)
* [AlgoMaster: IP Address](https://algomaster.io/learn/system-design/ip-address)
* [AlgoMaster: TCP vs UDP](https://algomaster.io/learn/system-design/tcp-vs-udp)
* [AlgoMaster: Checksums](https://algomaster.io/learn/system-design/checksums)
* [AlgoMaster: Latency vs Throughput](https://algomaster.io/learn/system-design/latency-vs-throughput)
