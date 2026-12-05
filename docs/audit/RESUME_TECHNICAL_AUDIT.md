# ChatMee technical audit for a Java Backend Intern resume

Date: 2026-11-01. Read-only audit of code, tests, CI config, ADRs and git history. `./mvnw verify` was NOT run, so "VERIFIED TESTED" means the test exists and its assertions match the claim, not that it was observed passing.

## 1. Executive summary

ChatMee is a chat backend with two main parts. A Spring Boot 4 / Java 17 service exposes REST under `/api/v1` and STOMP over WebSocket at `/ws`. A Next.js frontend is deployed on Vercel.

- Features: OAuth2 login (Google/GitHub), group/private/direct rooms, consent-based membership (invitations and DM requests), messaging, presence and typing, rate limiting, abuse reports.
- Storage: MongoDB holds users, rooms, participants and messages. Redis holds presence, rate-limit counters and short-lived WebSocket tokens.
- Size: 461 commits, about 80 test files, 702 `@Test` annotations (parameterized tests undercounted).
- Authorship: mostly one human author in the commit log, but AGENTS.md, ticket reports and project notes show AI agents wrote much of the code under a spec -> ticket -> review workflow. Frame the contribution as design, specification, review and test-driven verification, not "hand-wrote everything".

## 2. Verified architecture

| Layer | What exists |
|---|---|
| `controller/` | REST controllers plus STOMP controllers (`ChatWebSocketController`, `TypingController`, `PresenceWebSocketController`). |
| `service/` | Use cases, plus per-room-type strategy policies (`service/policy/*`). |
| `repository/` | Spring Data Mongo with custom `@Query`/`@Update` atomic operations. |
| `security/` | `WsTokenService`, `WsSessionRegistry`, `AuthChannelInterceptor`, `RoomSubscriptionInterceptor`, `RateLimitingFilter`, `WsRateLimitInterceptor`. |
| Redis | `presence-registry.lua`, pub/sub (`RedisPresencePublisher`/`Subscriber`), counters, WS tokens. |
| Ops | Multi-stage non-root Dockerfile, GitHub Actions (backend, frontend, e2e, CodeQL), JaCoCo, request-id/MDC logging. |

The "target" layout in AGENTS.md (`web/`, `domain/`, `websocket/`) is not reached yet. Do not describe the architecture in those terms.

## 3. Deep technical findings

### A. Redis presence registry (strongest)
- VERIFIED IMPLEMENTED: `presence-registry.lua` run via `DefaultRedisScript` from `PresenceService.execute`. Operations: add, remove, refresh, sweep, idle-sweep, read.
- Keys: `online` (set), `pending` (sorted set of grace deadlines), `sessions:<user>` (hash of instance:session), `alive:<instance>` (TTL lease). All share the `{registry}` hash tag.
- Why Lua: multi-step transitions must be atomic across instances ("HDEL session; if hash empty, schedule grace"; "SADD online; publish only if newly added"). Deadlines use Redis `TIME`, so no app-clock skew.
- Behaviors: 10 s reconnect grace; crash cleanup when an instance lease (45 s TTL) expires; `refresh` replays the instance's local snapshot after a Redis outage; `idle-sweep` exits early when nothing is pending (commit 6b20b32); events publish only on real online/offline transitions.
- Fail-open: on `DataAccessException`, returns local sessions instead of rejecting STOMP.
- VERIFIED TESTED: `PresenceRegistryIT` (5 tests, Testcontainers redis:7): two instances with duplicate CONNECT/DISCONNECT and exactly one event per transition; crashed instance pruned; registry-recovery reconcile; concurrent connect/disconnect; idle sweep vs refresh pruning a crashed peer.
- Caveats: "multi-instance" in tests = two `PresenceService` objects in one JVM sharing one Redis, not separate processes. Methods are `synchronized` and call Redis while holding the monitor. The script touches `sessions:<id>` keys not declared in `KEYS` (safe on single node / shared hash tag, not on a sharded cluster without it).

### B. Capacity-safe room membership without transactions (strong, easy to explain)
- VERIFIED IMPLEMENTED: `ChatRoomRepository.reserveSeat` (guarded `$inc` where `memberCount < maxParticipants`; missing counter = 0; `maxParticipants <= 0` = unlimited), `releaseSeat` (never below 0), `ParticipantService.insertMember` (reserve -> insert -> compensate on failure), unique `(chatRoomId, userId)` index, `updateEditableFields` re-checks capacity against the live counter.
- ADR-0005: the old `@Transactional` annotations had no effect (no `MongoTransactionManager`); alternatives compared (transactions, `@Version`, count-per-join).
- VERIFIED TESTED: `RoomMembershipIT`: 20 concurrent joins, capacity 10 -> exactly 10 successes, 10 rows, `memberCount == 10`; same user joining concurrently -> one row, losers' seats returned; legacy rooms, capacity shrink, soft delete.
- Admitted limitations: a crash between reserve and insert leaves the counter one too high (safe, wasteful); near capacity a duplicate join may report ROOM_FULL instead of ALREADY_PARTICIPANT; no recount job.

### C. WebSocket authentication and session revocation (strong, with caveats)
- VERIFIED IMPLEMENTED: `WsTokenService.issueToken` (32-byte `SecureRandom`, Redis TTL 60 s); `AuthChannelInterceptor` reads `X-WS-Token` on CONNECT and strips it from the message; `consumeToken` uses `getAndDelete` (single use); `WsSessionRegistry.bindToken` binds token -> HTTP session -> transport socket; SEND/SUBSCRIBE re-check the binding per frame; SEND destinations are an allowlist; subscriptions are authorized against live membership.
- Revocation: `WsSessionRegistry` implements `HttpSessionListener`/`HttpSessionIdListener`; logout, expiry or session-id change closes sockets; a `revoked` map blocks a token issue racing the servlet's pre-invalidation callback; `beforeHandle` drops queued outbound messages for ended sessions.
- Fail-closed on Redis outage with a fixed-message exception (no token or Redis text in ERROR frame or logs).
- VERIFIED TESTED: `WsSessionRegistryTest` (10), `WsTokenServiceTest`, `SubscriptionRevocationIT` (leave/delete/remove-member revocation; includes a direct DB delete to simulate another instance).
- Weaknesses: `WsSessionRegistry` bindings are in-memory per JVM (its own comment says "existing single backend process"), so logout on instance A would not close sockets on instance B. Per-frame authorization queries Mongo. ADR-0008 uses a single STOMP inbound worker (ordering over throughput). Do not call the whole system "secure"; cite specific tested mechanisms.

### D. Message idempotency and pagination (moderate)
- `Message` has a partial unique index `(chatRoomId, senderId, clientMessageId)`; `MessageService` catches `DuplicateKeyException` and returns the stored message. `MessageCursor` is strictly validated; index `{chatRoomId, createdAt:-1, _id:-1}`.
- Tests: `MessageServiceTest` (duplicate id, cursor); `MessageRepositoryIT` exists but was not opened.

### E. Rate limiting (modest, with a flaw)
- `RateLimitingService`: fixed-window Redis `INCR` + `EXPIRE`, plus daily per-user action limits; fails open. `INCR` and `EXPIRE` are separate calls, so a crash between them can leave a counter without TTL (a Lua script would fix it). `RateLimitingIT` and `WsRateLimitIT` exist but were not inspected.

### F. Engineering practices
- 8 ADRs, 16 specs with ACs, ticketed work (CM-xxx), CI running `./mvnw -B verify`, CodeQL, JaCoCo gate, non-root multi-stage Dockerfile.
- Coverage gate: 80% line coverage on the `service*` package only.
- DEPLOYED: README links a live Vercel demo and describes Render; production URLs were not called (forbidden by AGENTS.md). Dockerfile/CI are evidence of deployability, not uptime.

## 4. Evidence matrix

| Contribution | Implementation | Test evidence | Status |
|---|---|---|---|
| Atomic Redis presence registry (Lua) | `presence-registry.lua`, `PresenceService` | `PresenceRegistryIT` (5), `PresenceServiceTest` | IMPLEMENTED + TESTED (not multi-JVM) |
| Capacity-safe joins | `ChatRoomRepository.reserveSeat/releaseSeat`, `ParticipantService.insertMember`, ADR-0005 | `RoomMembershipIT` (20 threads) | IMPLEMENTED + TESTED |
| Single-use WS token + binding + revocation | `WsTokenService`, `WsSessionRegistry`, `AuthChannelInterceptor` | `WsTokenServiceTest`, `WsSessionRegistryTest`, `SubscriptionRevocationIT` | IMPLEMENTED + TESTED; single-instance revocation |
| Idempotent sends + cursor pagination | `Message` index, `MessageService`, `MessageCursor` | `MessageServiceTest`, `MessageRepositoryIT` | IMPLEMENTED; IT not inspected |
| Rate limiting | `RateLimitingService`, `RateLimitingFilter` | `RateLimitingIT`, `WsRateLimitIT` | IMPLEMENTED; tests not inspected; INCR/EXPIRE gap |
| Multi-instance scaling | ADR-0002, README | none across processes | DOCUMENTED ONLY / INCOMPLETE |
| Production performance, user counts | none | none | UNVERIFIED |

## 5. Resume-worthy contributions, ranked

1. Redis Lua presence registry (grace period, crash/outage recovery, transition-only events).
2. Atomic seat reservation with compensation, proven by a 20-thread test.
3. WebSocket auth hardening (single-use tokens, session binding, revocation on logout).
4. Idempotent messaging and cursor pagination.
5. Engineering practice (ADRs, spec-driven workflow, CI with Testcontainers, coverage gate): one line only.

## 6. Recommended resume bullets

### Three-bullet version
- Built a Redis Lua presence registry for a Spring Boot/STOMP chat app, atomically tracking per-instance sessions with a 10 s reconnect grace period, lease-based crash cleanup and transition-only pub/sub events, verified by Testcontainers tests with two service instances sharing one Redis.
- Eliminated a room-capacity race in MongoDB without multi-document transactions by using guarded atomic `$inc` seat reservation, a unique `(room, user)` index and compensating release, validated by a 20-thread integration test (capacity 10 -> exactly 10 joins).
- Secured WebSocket access with 60 s single-use Redis tokens consumed via `GETDEL`, bound to the HTTP session and revoked on logout or session expiry, with per-frame authorization and tests for token reuse, expiry and revocation.

### Two-bullet version
- Designed a Redis Lua presence registry (atomic session tracking, 10 s reconnect grace, lease-based crash cleanup) for a Spring Boot STOMP chat backend, covered by Testcontainers integration tests.
- Fixed a room-capacity race in MongoDB with atomic `$inc` seat reservation, a unique index and compensation instead of transactions (20-thread test: capacity 10 -> exactly 10 joins), and added single-use WebSocket tokens bound to HTTP sessions and revoked on logout.

### Caveats per bullet
- Presence: do not say "multi-instance in production" or "distributed"; say "two instances sharing one Redis in tests".
- Capacity: state that the counter may be one too high after a crash (ADR-0005).
- WS auth: revocation is in-memory per JVM; do not claim distributed session revocation.

## 7. Technical skills supported

- Java 17, Spring Boot 4, Spring Security (OAuth2 client), Spring Data MongoDB, Spring Data Redis, STOMP/WebSocket, Bean Validation.
- MongoDB (atomic updates, unique/partial/compound indexes), Redis (Lua, sets, sorted sets, TTL, pub/sub), Docker, GitHub Actions.
- JUnit 5, Mockito, AssertJ, Awaitility, Testcontainers, JaCoCo, WebMvcTest.
- ADRs and spec-driven development, concurrency testing, structured logging with request IDs, CodeQL.
- Secondary: TypeScript, Next.js 16, Zustand.
- Do not list: Kubernetes, Kafka, microservices, JWT, "scalable/distributed".

## 8. Interview questions and answer points

1. Why Lua instead of multiple Redis commands? Scripts run atomically (no interleaving between remove / check-empty / schedule), one round trip, Redis `TIME` avoids clock skew.
2. Client disconnects unexpectedly? Session entry removed on the disconnect event; if an instance dies, its 45 s lease expires and the sweep removes its sessions; then the grace deadline applies.
3. How does grace avoid flapping? Last-session removal only adds to `pending` with `now + grace`; a reconnect does `ZREM pending` and does not re-publish because the user is still in `online`.
4. Stale or duplicate presence? Idempotent ops (`HDEL`/`SADD` return values gate publishes); `refresh` reconciles the local snapshot after an outage.
5. Atomic room membership? Conditional `$inc` is atomic per document; unique index handles duplicates; compensation handles insert failure; residual risk is counter too high, never too low.
6. WS auth vs REST auth? REST uses cookie + CSRF; WS uses a token because frontend (Vercel) and backend (Render) are separate deployments; per ADR-0004 amendment, cookies are not impossible, just configuration-dependent.
7. Why single-use tokens? A leaked or replayed token cannot open a second socket; 60 s TTL bounds exposure; `GETDEL` is atomic.
8. What do the integration tests verify and not? Lua logic against real Redis, concurrency on real Mongo, STOMP delivery and revocation. Not separate JVMs, partitions or load.
9. Multiple backend instances? Presence and token store are shared via Redis; socket-to-session binding and revocation are in-memory, so logout on one instance does not close sockets on another.
10. Trade-offs to volunteer: fail-open presence and rate limiting, single inbound worker (ADR-0008), non-atomic INCR+EXPIRE, Redis calls under a monitor in `PresenceService`.

## 9. Missing evidence / claims not to use

- Performance or scale numbers, "low latency", "scalable", "high availability" (no benchmarks; ADR-0008 limits throughput).
- "Multi-instance deployed": tests simulate it in one JVM; no evidence of more than one running backend.
- "Production-ready" or live uptime: not verified.
- "80% test coverage": the gate covers the service package only.
- "Secure"/"implemented OAuth2": login is Spring's standard client; the contribution is the WS token layer.
- Sole authorship: AI agents wrote much of the code.
- Not inspected: `RateLimitingIT`, `WsRateLimitIT`, `MessageRepositoryIT` internals, and `./mvnw verify` results. Run `./mvnw verify` once before relying on this.


---

# 7. Performance baseline and bottleneck investigation (2026-11-01)

Scope: baseline only. No application code was changed and nothing was optimized. Harness, scripts and raw data live in `bench/perf-baseline/` (see its `README.md` for exact commands). Evidence labels: **[V]** verified benchmark result, **[S]** observation from source inspection, **[H]** hypothesis needing more work.

## 7.1 Environment

| Item | Value |
|---|---|
| Commit / tree | `ec33251` (develop); only untracked files (`bench/`, this doc) |
| App | Spring Boot 4.1.2, Java 21.0.12 (Temurin), default heap, no JVM flags; runs from the Maven test classpath via `E2eApplication --preview` (profile `e2e`, root log level WARN, session timeout 30 min) |
| Redis / Mongo | redis 7.4.11 and mongo 7.0.43, Testcontainers, throwaway, no volume, no container CPU/memory limits |
| Host | AMD Ryzen 7 8845HS, 31 GB RAM, Windows 11. Docker VM exposes 4 CPUs / 8 GB. App, containers and load generator all share this one machine |
| Concurrency settings [S] | STOMP inbound pool 1/1, queue 100 (ADR-0008, `config/WebSocketConfig.java:54-57`); outbound 4/16, queue 100; heartbeat scheduler 2; WS send rate limit 10 frames / 5 s / user |
| Auth | Real flow: OAuth2 authorization-code against the repo's loopback OAuth fixture, session cookie, `POST /api/v1/auth/ws-token`, `X-WS-Token` on STOMP CONNECT. Each virtual user is a distinct synthetic account |
| Load generator | One Node 23 process, raw STOMP 1.2 over `ws`, heartbeats disabled (`0,0`) |

Factors that affect results: shared CPU between load generator, JVM, Docker and Windows; Windows timer granularity (about 15 ms; harness event-loop lag was 14 to 17 ms max in every messaging run); JIT warm-up (5 s warm-up used, the JVM was already warm from earlier runs); default Mongo/Redis container tuning; loopback networking (no real network latency); the e2e profile differs from prod (WARN logging, no Render/Atlas/Upstash round trips).

## 7.2 Scenarios not run

- **C. REST message sending: cannot be tested. [S]** `MessageController` only has `GET /api/v1/rooms/{roomId}/messages`. Messages are created only via STOMP `/app/chat.sendMessage`. No workaround was invented.
- Production services were never contacted. No destructive tests were run.

## 7.3 Method

- Per run: log in N users, create `N/10` PUBLIC rooms (10 members each), connect and subscribe every user, then each user sends one TEXT frame per `1/rate` s. Warm-up 5 s (excluded), measured window 30 s, 8 s drain. 3 interleaved repetitions per configuration.
- Delivery is **verified at every receiver**: each frame carries a unique `tempId`; a message counts as delivered only when the subscriber receives the broadcast carrying that `tempId`. Missing, duplicate and unknown deliveries and STOMP ERROR / `/user/queue/errors` frames are counted.
- Latency = receive time minus the sender's send time, both from the same process clock (no clock skew), for all receivers including the sender.
- Presence: an observer subscribes to `/topic/presence` (it must share a room with each user, because delivery is filtered per viewer). Oracle: each user must produce exactly one online and exactly one offline event (reconnects occur inside the 10 s grace window).
- Resource sampling every 2 to 3 s: JVM CPU and RSS (process counters), Redis and Mongo container CPU and memory (`docker stats`), `redis INFO commandstats` per run, thread dumps via `jcmd`.

## 7.4 A. WebSocket messaging results [V]

Rooms of 10, 1 msg/s per user. Median of 3 runs, min-max in brackets. Raw: `bench/perf-baseline/results/messaging.csv`.

| Users | Sent msg/s | Delivered/s | Lost | Dup | Errors | p50 ms | p95 ms | p99 ms |
|---|---|---|---|---|---|---|---|---|
| 10 | 10 | 100 | 0 | 0 | 0 | 19 (19-20) | 30 (30-31) | 38 (35-40) |
| 25 | 25 | 225 | 0 | 0 | 0 | 19 (18-22) | 32 (26-37) | 42 (31-47) |
| 50 | 50 | 500 | 0 | 0 | 0 | 24 (21-28) | 52 (42-59) | 63 (53-71) |
| 100 | 100 | 1000 | 0 | 0 | 0 | **325 (299-347)** | **395 (394-448)** | **441 (430-564)** |

All 12 runs: 0 connection failures, 0 missing, 0 duplicate deliveries, 0 error frames (about 160,000 verified deliveries in the main series). Zero loss was observed even in the degraded 100-user runs; only latency degraded.

**Degradation point:** between 50 and 100 msg/s of aggregate inbound sends the median jumps from about 24 ms to about 325 ms (13x).

Diagnostic series (one factor changed at a time, 3 runs each):

| Config | Sent msg/s | Sockets | Fan-out | p50 ms | p95 ms |
|---|---|---|---|---|---|
| D2: 100 users, 0.5 msg/s each | 50 | 100 | 10 | 26 | 72 |
| D1: 100 users, rooms of 2, 1 msg/s | 100 | 100 | 2 | 239 | 330 |
| D3: 50 users, 2 msg/s each | 100 | 50 | 10 | 347 | 428 |
| A-u100 (from above) | 100 | 100 | 10 | 325 | 395 |

Latency tracks the **aggregate send rate**, not socket count and not fan-out: 50 msg/s with 100 sockets is fast; 100 msg/s is slow with 50 sockets, 100 sockets, fan-out 2 or fan-out 10.

Resource use at the knee (100 msg/s): JVM about 34 to 47% of the 4 visible cores, Mongo container about 64 to 83% of one core, Redis about 1% of one core, system CPU 37 to 80%. At 50 msg/s: JVM about 16 to 23%, Mongo about 28 to 38%.

**Single inbound worker (ADR-0008).** Dense sampling (35 thread dumps per run, diagnostic runs `DN50`/`DN100`, which perturb timing) of the `clientInboundChannel` thread: at 100 msg/s it was idle 11/35, blocked reading a Mongo socket 16/35, other Mongo/driver frames 8/35. At 50 msg/s: idle 13/35, Mongo socket read 12/35. Interpretation:
- **[V]** The latency knee depends on send rate (table above).
- **[S]** All inbound frames, including `MessageService.sendMessage` and its Mongo reads and writes, run on the single worker, and the worker spends most of its non-idle time waiting on synchronous Mongo round trips.
- **[H]** The most likely bottleneck is that one worker doing blocking Mongo I/O per message (roughly 80 to 100 msg/s capacity here). **This is not proven:** the worker was still idle in about 31% of samples at 100 msg/s, 35 samples per run is a thin estimate, and dumps perturb timing. Confirming it needs an experiment this task forbids (raising the pool in a throwaway branch and re-running A-u100), or JFR with queue-depth metrics. Mongo at 64 to 83% of a core is close enough to be a co-bottleneck, and was not separated.
- The ADR's predicted consequence (a slow database delays every inbound session, head-of-line blocking) matches the behaviour observed. Queue saturation (capacity 100) was not reached: no rejections or errors occurred.

## 7.5 B. Presence registry results [V]

Median of 3 runs (min-max in `results/summary.md`). Raw: `results/presence.csv`.

Connect storm (all N sockets open at once, tokens pre-fetched):

| Users | Time until last CONNECTED | CONNECTED p50 / p95 / p99 ms | Exact-once online+offline | Dup | Missing |
|---|---|---|---|---|---|
| 50 | 114 ms | 66 / 105 / 110 | 150/150 | 0 | 0 |
| 100 | 210 ms | 123 / 193 / 199 | 300/300 | 0 | 0 |
| 200 | 537 ms | 266 / 507 / 526 | 600/600 | 0 | 0 |
| 400 | 1354 ms | 754 / 1227 / 1328 | 1200/1200 | 0 | 0 |

Connect time grows roughly linearly with N (about 2.3 to 3.4 ms per connection), i.e. connections are effectively processed one after another.

Churn (each user: new token, connect, hold 300 ms, disconnect, wait 400 ms, for 30 s):

| Users | Connect+disconnect ops/s | CONNECTED p50 / p95 / p99 ms | Online-event propagation p50 / p95 / p99 ms | Exact-once | Dup | Missing |
|---|---|---|---|---|---|---|
| 25 | 68 | 13 / 31 / 40 | 6 / 7 / 7 | 75/75 | 0 | 0 |
| 50 | 134 | 30 / 59 / 73 | 7 / 10 / 12 | 150/150 | 0 | 0 |
| 100 | 254 | 52 / 187 / 253 | 12 / 54 / 63 | 300/300 | 0 | 0 |

Correctness: in all 21 runs plus the diagnostic run, every user produced exactly one online and one offline event, with no duplicates or misses and no connection failures. The offline event arrives about 24 s after the final disconnect (10 s grace plus the 15 s sweep period). Server-side presence add happens after CONNECTED is sent, so the client-visible figure is "online event propagation" (CONNECTED to observer receiving the event), not the Lua call time.

**Lock contention (PresenceService) [S + V].** `PresenceService` methods are `synchronized` and call Redis while holding the monitor (`service/PresenceService.java:51-91`). Thread dumps every about 0.25 s during churn with 100 users (60 dumps, diagnostic run `PDENSE-churn-u100`):
- In 20 of 60 dumps a thread held the monitor, and all 20 were inside the Redis call `execute`.
- In those dumps the monitor had 0 to 34 waiting threads (8 of the 20 had 8 or more). Waiters: 95 `clientOutboundChannel` samples (connect listener, `PresenceEventListener.handleWebSocketConnectListener`) and 68 Tomcat `http-nio-...-exec` samples (disconnect listener). So contention is real, occurs on the outbound pool and on Tomcat request threads (which are shared with REST traffic), and the queue builds under churn.
- Evidence against it limiting throughput at this scale: the Redis script costs only 90 to 185 µs per call (`INFO commandstats`, usec_per_call), Redis stayed under about 9% of a core, correctness held, and 254 ops/s completed with p99 CONNECTED of about 250 ms.
- Verdict: contention is verified to exist and to queue up to dozens of threads; whether it limits throughput was **not** shown, because the connect path is also serialized upstream (storm times scale linearly). A rough estimate of about 1 ms monitor hold per operation (33% occupancy at about 250 ops/s) is **[H]** and includes dump perturbation. The Redis round trip inside the monitor is the cost the `synchronized` design adds beyond the Lua cost.
- Redis/network latency: not a bottleneck here (loopback, Redis mostly idle). A hosted Redis with 5 to 50 ms RTT would multiply the time the monitor is held; **not measured**, because production targets are forbidden.

## 7.6 Verified vs observed vs hypothesis

- **Verified benchmark results [V]:** delivery correctness (0 loss/dup/errors) up to 100 users and 100 msg/s; the latency table; the knee between 50 and 100 msg/s of aggregate sends and its dependence on send rate rather than sockets or fan-out; presence exact-once transitions in 22 runs; storm and churn timings; Redis script cost and Redis CPU; monitor queueing during churn.
- **Source observations [S]:** no REST message-creation endpoint; inbound pool of 1; synchronous Mongo calls in the send path; `synchronized` Redis calls in `PresenceService`; per-viewer presence filtering (`security/PresenceSubscriptionInterceptor.java`, adds a visibility lookup per delivery); `WsSessionRegistry` also uses `synchronized` (`security/WsSessionRegistry.java:55-150`).
- **Hypotheses [H]:** the single inbound worker plus blocking Mongo I/O sets the roughly 100 msg/s ceiling; Mongo container CPU may co-limit; the `synchronized` presence cost grows with Redis RTT; storm connect time is dominated by serialized upstream handling.

## 7.7 What These Results Do NOT Prove

- Not production capacity, scalability or readiness. One machine, loopback, no network latency, default tuning, throwaway data, and the load generator competing for CPU with the system under test.
- Not a maximum: the knee was found with at most 100 users (400 for presence) and the per-user WS rate limit (10 frames / 5 s) caps per-user send rate. Behaviour well beyond about 100 msg/s was not explored.
- Not multi-instance behaviour: one backend instance. No cross-instance Redis pub/sub fan-in, no `WsSessionRegistry` cross-node effects.
- Not the root cause of the knee: the single-worker explanation is a hypothesis (see 7.4).
- Not tail behaviour at scale: 30 s windows, 3 repetitions, p99 over 1,500 to 3,000 sent messages per window.
- Not realistic traffic: constant-rate 40-character TEXT messages, equal-size rooms, no history reads, typing frames, or real-network reconnect storms. Heartbeats were disabled in the harness, unlike the real client.
- Not frontend or browser-perceived latency.
- Not durability or data-loss properties of Mongo/Redis; only broadcast delivery to live subscribers was verified.
- Storm-mode presence propagation figures mix harness and server queueing; treat as indicative.
- No claim of "secure", "scalable" or "production-ready" follows from these numbers.

## 7.8 Resume recommendation

Results that are **strong enough to mention in a bounded form** (3 repetitions, tight ranges, scripts committed, correctness verified):
- "Built a STOMP load-test harness (real OAuth login, single-use WS token) that verifies delivery at every subscriber. Local baseline: 100 concurrent WebSocket users, 100 msg/s, 1,000 deliveries/s, zero lost or duplicate messages; p50 about 24 ms at 50 msg/s."
- "Found a latency knee at about 100 msg/s (p50 24 ms to 325 ms) that follows send rate rather than connection count, consistent with the single inbound worker documented in ADR-0008."
- "Verified presence correctness under 400-connection storms and about 250 connect/disconnect ops/s: exactly one online and one offline transition per user across 22 runs."
- "Showed with thread dumps that `synchronized` Redis calls in `PresenceService` queue up to about 30 threads under churn."

**Do not claim:** production capacity, "supports N concurrent users", any throughput improvement (nothing was optimized), or that the single worker is the proven cause. Attach "local, single machine, 3 runs" to any number. These figures are most useful as a before-baseline. Suggested next step (outside this task): change one factor (inbound pool size, or moving the Redis call out of the monitor), rerun `series-a.sh` and `series-b.sh`, and only then claim an improvement with before/after numbers.
