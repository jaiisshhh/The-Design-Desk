# Containers, Orchestration and Autoscaling

The primer's [horizontal scaling](#horizontal-scaling) lesson says scaled-out servers should be stateless clones, and its [scaling on AWS](primer:solutions/system_design/scaling_aws/README.md) solution adds autoscaling groups, noting that "it could take some time before a system appropriately scales up to meet increased demand". This lesson covers how fleets of stateless services are packaged, scheduled, scaled and deployed today: containers, Kubernetes-style orchestration, autoscaling, deployment strategies, service meshes and serverless.

## Containers vs virtual machines

| | Virtual machine | Container |
|---|---|---|
| Isolation | Own guest operating system on a hypervisor | Process isolation on a shared host kernel (Linux namespaces + cgroups) |
| Start-up time | Tens of seconds to minutes | Usually seconds or less |
| Size | Gigabytes | Megabytes to hundreds of MB |
| Density | Lower | Higher |
| Security boundary | Stronger | Weaker by default (shared kernel) |

A **container image** packages the application with its dependencies in immutable layers and is stored in a **registry**. The same image runs on a laptop, in CI and in production — the "clones" the primer describes, made reproducible.

## Orchestration (Kubernetes)

Running hundreds of containers across many machines needs a scheduler. Kubernetes (which builds on lessons from Google's internal Borg system) works by **declared desired state**: you describe what should run, and control loops continuously reconcile reality with it.

Key objects:

* **Pod**: one or more containers scheduled together on one machine.
* **Deployment**: keeps `N` replicas of a pod running and performs rolling updates.
* **Service**: a stable name and virtual IP that load-balances across the pods behind it — built-in [service discovery](#service-discovery).
* **Ingress / Gateway**: HTTP routing from outside the cluster ([layer 7 load balancing](#layer-7-load-balancing)).
* **ConfigMap / Secret**: configuration and credentials injected at runtime.
* **StatefulSet**: for stateful systems (databases, brokers): stable identities and persistent volumes per replica.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: read-api
spec:
  replicas: 3
  selector:
    matchLabels:
      app: read-api
  template:
    metadata:
      labels:
        app: read-api
    spec:
      containers:
        - name: read-api
          image: registry.example.com/read-api:1.4.2
          ports:
            - containerPort: 8080
          resources:
            requests: { cpu: "250m", memory: "256Mi" }
            limits: { memory: "512Mi" }
          readinessProbe:
            httpGet: { path: /healthz, port: 8080 }
            periodSeconds: 5
```

* **Requests** tell the scheduler how much CPU and memory to reserve (bin-packing pods onto machines); **limits** cap usage — a container over its CPU limit is throttled, one over its memory limit is killed (OOM) and restarted.
* **Readiness probes** keep traffic away from pods that are not ready; **liveness probes** restart stuck ones ([resilience patterns](supp:resilience-patterns)).
* If a machine dies, its pods are rescheduled elsewhere automatically.

## Autoscaling

* **Horizontal pod autoscaling**: adjust the number of replicas from a metric. Kubernetes' algorithm is essentially `desired = ceil(current × currentMetric / targetMetric)` — 4 pods at 90% CPU with a 60% target become 6 pods.
* **Vertical autoscaling**: change the CPU/memory given to each replica.
* **Cluster autoscaling**: add or remove machines when pods cannot be scheduled or nodes sit idle.
* **Scale on the right signal**: CPU for compute-bound services; requests per second or latency for I/O-bound ones; **queue depth** for workers (see the [message queue demo](/toolkit/queue)).
* **Avoid flapping** with stabilization windows and cooldowns; scale up quickly, scale down slowly.
* **Plan for lag**: new instances take time to start and warm caches. Keep headroom, pre-scale before known peaks (scheduled scaling), and use [back pressure](#back-pressure) and [load shedding](supp:resilience-patterns) while capacity catches up.

## Deployment strategies

| Strategy | How | Trade-off |
|---|---|---|
| Rolling update | Replace instances a few at a time | Default; old and new versions run side by side briefly |
| Blue-green | Bring up a full new environment, switch traffic at once | Instant rollback; double capacity during the switch |
| Canary | Send a small percentage of traffic to the new version, watch metrics, then expand | Catches problems early; needs good [observability](supp:observability) |
| Feature flags | Deploy code dark, enable features at runtime | Decouples deploy from release; flag debt |

Because old and new versions run at the same time, database schema changes must be backward compatible (expand, migrate, then contract).

## Service mesh

A **service mesh** (for example Istio or Linkerd) routes service-to-service traffic through proxies — classically a "sidecar" proxy next to every service instance; some meshes also offer a per-node proxy mode — and moves cross-cutting concerns out of application code: mutual TLS between services ([authentication](supp:authentication-and-authorization)), retries and timeouts, traffic splitting for canaries, and uniform metrics and traces. The cost is another layer of infrastructure and some latency per hop.

## Serverless (functions as a service)

Platforms such as AWS Lambda run a function per event and scale from zero automatically, charging for what is used (for Lambda, per request plus execution time × memory) rather than for idle servers.

* Great for spiky or low-volume workloads, glue code and event processing.
* **Cold starts** add latency when a new instance starts; executions have time limits (15 minutes on Lambda); instances can be frozen or discarded between invocations, so long-lived connections and local state cannot be relied on.

### Disadvantage(s): orchestration

* Significant operational complexity and learning curve; small systems may not need it.
* Stateful workloads are harder to run well on a scheduler designed for stateless pods.
* Mis-sized resources hurt: requests set too high waste money; requests set too low overpack nodes, causing contention and evictions under memory pressure; limits set too low cause CPU throttling and OOM kills.

## Source(s) and further reading

* [Kubernetes overview](https://kubernetes.io/docs/concepts/overview/)
* [Horizontal Pod Autoscaling](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/)
* [Large-scale cluster management at Google with Borg](https://research.google/pubs/large-scale-cluster-management-at-google-with-borg/)
* [What is a container? (Docker docs)](https://docs.docker.com/get-started/docker-overview/)
* [Liveness, readiness and startup probes (Kubernetes)](https://kubernetes.io/docs/concepts/workloads/pods/probes/)
* [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/) and [Istio ambient mode overview](https://istio.io/latest/docs/ambient/overview/)
* [BlueGreenDeployment](https://martinfowler.com/bliki/BlueGreenDeployment.html) and [CanaryRelease](https://martinfowler.com/bliki/CanaryRelease.html) (Martin Fowler)
