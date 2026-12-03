# CM-122: Upgrade the backend JDK from 17 to the next LTS

## Why

CM-122. The backend compiles and runs on Java 17 (pom, Docker image, CI), while every local machine already builds with JDK 21 targeting 17. The PostgreSQL migration (docs/plan/MIGRATION-PLAN.md, Track A) will write a large amount of new persistence code; writing it once at the target language level is cheaper than upgrading afterwards. Doing the upgrade **before** the migration, and re-measuring the performance baseline on the new JDK, keeps the later Mongo-versus-PostgreSQL comparison (CM-126) free of JDK effects. AGENTS.md requires a major version upgrade to be its own ticket.

## What Changes

- Raise the backend Java level from 17 to the target LTS decided by the owner: **JDK 25** (design.md D-1).
- Update every place that pins Java 17: `backend/pom.xml` (`java.version`), `backend/Dockerfile` (three `temurin-17` images), `.github/workflows/backend-ci.yml` and `.github/workflows/e2e-ci.yml` (`setup-java` 17).
- Update the stack lines in `AGENTS.md`, `README.md`, `backend/README.md` and `openspec/config.yaml`.
- Re-run `bench/perf-baseline` (series a, b, d) on the new JDK and record it as the new baseline.
- No behaviour change, no API or STOMP change, no new dependency. Virtual threads stay off (see Non-goals).

Out of scope:
- Enabling `spring.threads.virtual.enabled` (measured separately in CM-126).
- Rewriting `EmojiValidator` with the emoji properties added to `Character` in JDK 21 (possible follow-up).
- Any change to Spring Boot, Spring Security or other dependency versions beyond what the JDK bump forces.
- The PostgreSQL and SPA migrations themselves.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
None. This is a tooling-only change (`skip_specs: true` in `.openspec.yaml`): no requirement in `openspec/specs/` changes. Every existing scenario must keep passing.

## Impact

- **Build and runtime:** `backend/pom.xml`, `backend/Dockerfile`; the Render image gets a new base image (owner deploys as usual; no Render setting changes).
- **CI:** `backend-ci.yml`, `e2e-ci.yml`.
- **Developers:** JDK 21 is already installed locally; choosing 25 means installing Temurin 25 on every machine and in every worktree.
- **Docs:** `AGENTS.md`, `README.md`, `backend/README.md`, `openspec/config.yaml`, `docs/ops/upgrade-spring-boot-4.md` (note that Java no longer stays 17).
- **Related:** docs/plan/MIGRATION-PLAN.md (its constraint "the backend stays Java 17" is lifted by this change), ADR-0008 (single inbound worker, unchanged).
