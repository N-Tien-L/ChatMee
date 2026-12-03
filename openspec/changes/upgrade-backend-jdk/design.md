# Design

## Context

- Spring Boot 4.1.2 (parent POM) has a Java 17 baseline. The backend pins 17 in four places: `backend/pom.xml`, `backend/Dockerfile`, `backend-ci.yml` and `e2e-ci.yml`.
- Local machines already run Temurin 21.0.12 and compile with `--release 17`, so day-to-day development already exercises a newer JDK.
- Build plugins and test libraries that read class files: JaCoCo 0.8.16 (pinned in the pom), Lombok, Mockito/Byte Buddy and Testcontainers (versions managed by Boot).
- `WsSessionRegistry` has five `synchronized` methods, and the STOMP channels use explicit `ThreadPoolTaskExecutor`s (inbound: one thread, ADR-0008).
- The PostgreSQL migration will add blocking JDBC calls on request and STOMP threads.

## Goals / Non-Goals

**Goals:**
- Build, test and run the backend on one LTS JDK newer than 17, identically on developer machines, CI and the Docker image.
- Keep behaviour unchanged: both done gates and the E2E suite stay green.
- Produce a new performance baseline on the new JDK before Track A of the migration starts.

**Non-Goals:**
- Turning on virtual threads.
- Using new language features in existing code.
- Upgrading any framework.

## Decisions

### D-1 Target LTS: 25 (DECIDED by the owner, 2026-12-03)

| | JDK 21 | JDK 25 |
|---|---|---|
| Status | LTS since 2023-09 | Current LTS since 2025-09 |
| Local machines | Already installed | Install Temurin 25 on every machine |
| Virtual threads | Pin the carrier thread inside `synchronized` (relevant to `WsSessionRegistry` and to JDBC drivers if virtual threads are enabled later) | JEP 491 (JDK 24) removes that pinning |
| Footprint | Baseline | Compact object headers (JEP 519) and AOT cache (JEP 483/515) can lower memory use and start time on small instances |
| Support window | Shorter | Longer |
| Risk | Lowest; same JDK the team uses today | Must confirm support in Spring Boot 4.1, Lombok (1.18.40+), JaCoCo 0.8.16, Byte Buddy, and the `maven:3.9-eclipse-temurin-25` / `eclipse-temurin:25-jre-alpine` images |

Decision (owner, 2026-12-03): **JDK 25**, because the virtual-thread pinning fix matters once JDBC arrives. If a compatibility check in task 1.1 fails and cannot be fixed by a patch-level bump, stop and ask the owner before falling back to 21.

### D-2 Upgrade before the migration

Do the upgrade first and re-baseline `bench/perf-baseline` on the new JDK. Upgrading during Track A would mix JDK and database effects in CM-126; upgrading after cutover would mean writing the new persistence code at the old language level.

### D-3 Keep virtual threads off

`spring.threads.virtual.enabled` changes the Tomcat request threads, not the STOMP channel executors. Virtual threads do not raise database throughput, because the Hikari pool stays the limit. They are evaluated with measurements in CM-126.

## Risks / Trade-offs

- **[Risk] A build plugin or bytecode library does not support the new class-file version** → Mitigation: task 1 checks each one before any file changes; fall back to 21.
- **[Risk] The Alpine JRE image for the target JDK is missing or behaves differently** → Mitigation: build the image locally and run the container smoke in task 3.
- **[Risk] A worktree or another machine still has only JDK 17 or 21** → Mitigation: `backend/README.md` states the required JDK, and Maven fails fast on `--release` with a clear message.
- **[Trade-off] Performance numbers change** → They are recorded as the new baseline, not compared against the JDK 17 run as a pass/fail gate.
