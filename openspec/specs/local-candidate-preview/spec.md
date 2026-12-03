# local-candidate-preview Specification

## Purpose
Let the owner exercise a frozen local candidate with synthetic accounts, fresh local data and ports separate from automated E2E, without credentials or production access.
Converted 1:1 from `docs/specs/SPEC-012-local-candidate-preview.md` (Approved by the owner request 2026-10-26). Related: CM-106 and the CM-094 local OAuth fixture.
Out of scope: deployment, real OAuth or account access, production data, paid services, hot-reloading an unverified source tree, and replacing the repository, E2E or owner release gates.

## Requirements

### Requirement: AC-012-1 Isolated preview stack
`npm run preview:local` SHALL start a loopback-only preview on ports 3200/3201/8200/9200 with fresh owned Mongo and Redis and synthetic OAuth, with no URL override and no env-file read.

#### Scenario: Start the preview
- **WHEN** the owner runs `npm run preview:local`
- **THEN** a loopback-only preview starts on the preview ports with fresh data and synthetic accounts

### Requirement: AC-012-2 Snapshot isolation
Preview frontend and backend classes SHALL be snapshots in ignored runtime output, and later source builds and E2E runs SHALL use independent files, data, processes and browser sessions.

#### Scenario: E2E while the preview runs
- **WHEN** an E2E run starts while the preview is up
- **THEN** it uses its own files, data, processes and browser sessions

### Requirement: AC-012-3 Safe start and stop
Unknown or nonlocal overrides SHALL fail before services start, occupied ports SHALL be preserved, and stop or failure SHALL target only recorded owned processes and Testcontainers resources, with no process-by-name kill, shared database cleanup or prune.

#### Scenario: Occupied port
- **WHEN** a preview port is already in use
- **THEN** startup fails clearly and the existing listener is left alone

### Requirement: AC-012-4 Existing gates unaffected
The E2E ports 3100/3101/8100/9100, production packaging and auth exclusion, and all repository gates SHALL keep passing; preview and browser smoke stay synthetic, not real-provider proof. The test-only launcher and provider SHALL be excluded from the production package, with no bypass header, new `permitAll`, wider production origins or secrets.

#### Scenario: Production package
- **WHEN** the production artifact is built
- **THEN** it contains no preview launcher or synthetic provider

### Requirement: Preview failure handling
Missing Docker, JDK or dependencies, occupied preview ports, or a failed build or readiness check SHALL fail clearly with bounded startup. One local preview process group and an immutable snapshot per run are used, with no new dependency.

#### Scenario: Docker missing
- **WHEN** Docker is not available
- **THEN** the preview fails clearly within the startup bound
