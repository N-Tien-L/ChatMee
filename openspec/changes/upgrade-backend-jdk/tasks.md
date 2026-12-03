# Tasks

`<N>` below is 25, the target JDK decided in design.md D-1.

## 1. Decide the target JDK

- [x] 1.1 Check that Spring Boot 4.1.2, Lombok (Boot-managed version), JaCoCo 0.8.16, Byte Buddy (Boot-managed) and the images `maven:3.9-eclipse-temurin-25` and `eclipse-temurin:25-jre-alpine` support JDK 25; record the findings in design.md D-1. Verify: each item has a cited release note or a passing local build.
- [x] 1.2 Owner records the choice of `<N>` in design.md D-1. Verify: D-1 is marked DECIDED with the version (25, 2026-12-03).

## 2. Raise the Java level

- [ ] 2.1 Set `<java.version><N></java.version>` in `backend/pom.xml`. Verify: `./mvnw -B verify` passes on JDK `<N>`, with the JaCoCo 80% service gate.
- [x] 2.2 Change the three `temurin-17` images in `backend/Dockerfile` to `<N>`. Verify: `docker build -t chatmee-backend:jdk<N> backend` succeeds.
- [ ] 2.3 Set `java-version: '<N>'` (and the step name) in `.github/workflows/backend-ci.yml` and `.github/workflows/e2e-ci.yml`. Verify: both workflows pass on the PR.

## 3. Prove behaviour is unchanged

- [x] 3.1 Run the built image locally against the compose Mongo and Redis and check `/actuator/health`. Verify: health returns `UP`.
- [ ] 3.2 Run the full E2E suite (`npm run test:e2e` in `frontend/`). Verify: the same pass count as on develop before the change (34/36 baseline).

## 4. Re-baseline performance

- [ ] 4.1 Re-run `bench/perf-baseline` series a, b and d on JDK `<N>`, and save the results next to `bench/perf-baseline/results/summary.md` as the new baseline. Verify: the new summary file exists and names the JDK version.

## 5. Update documentation

- [x] 5.1 Update the Java version in `AGENTS.md` §1, `README.md` (prerequisites and tree), `backend/README.md` (prerequisites), `openspec/config.yaml` (context) and `docs/ops/upgrade-spring-boot-4.md` (note that Java moved on), and lift the "stays Java 17" constraint in `docs/plan/MIGRATION-PLAN.md`. Verify: `git grep -nE "Java 17|JDK 17|temurin-17"` returns only historical reports and legacy specs.

## 6. Done gates

- [ ] 6.1 Run both done gates and record the results in the PR: backend `./mvnw verify`; frontend `npm run lint && npx tsc --noEmit && npm test && npm run build`. Verify: both pass.

## Workflow follow-up

- A fresh session reviews the branch (AGENTS.md section 5, step 6) before the PR.
- Owner deploys the new backend image to Render; no Render setting changes.
- After the merge to develop, archive this change with `openspec-archive-change`.
