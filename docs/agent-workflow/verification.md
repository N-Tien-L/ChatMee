# Slice Verification

Status: **v1, documentation only.** This document defines the narrow check for a worker slice and restates the full ChatMee done gates. It does not weaken either gate.

## 1. Full done gates

A code change is done only when both pass:

```bash
# Backend, from backend/
./mvnw verify

# Frontend, from frontend/
npm run lint && npx tsc --noEmit && npm test && npm run build
```

The backend `verify` runs:

- Surefire for `*Test` and `*Tests`;
- Failsafe for `*IT`;
- JaCoCo with an 80% line-coverage minimum on `com.lnt.chatmee.service*`;
- Testcontainers, which needs Docker.

Do not replace `./mvnw verify` with `./mvnw test`, and do not add `-DskipTests`, `@Disabled`, a loosened lint rule or a weakened typecheck setting.

The frontend commands combine the real package scripts in `frontend/package.json` (`eslint`, `vitest run`, `next build --turbopack`) with `npx tsc --noEmit`; `tsc` is not a package script of its own.

## 2. Narrow checks by slice type

| Slice touches | Narrow check | Full gate at acceptance |
|---|---|---|
| Backend unit or service logic | `cd backend && ./mvnw test -Dtest=ClassName#method_condition_expectedResult` | `./mvnw verify` |
| Backend web/slice test | `cd backend && ./mvnw test -Dtest=ClassName` | `./mvnw verify` |
| Backend integration test | Run the named IT through the normal `./mvnw verify` path; do not create a private runner | `./mvnw verify` (Docker required) |
| Frontend logic or component | `cd frontend && npx vitest run <path>` plus `npm run lint` and `npx tsc --noEmit` | `npm run lint && npx tsc --noEmit && npm test && npm run build` |
| Specs or OpenSpec artifacts | `npx @fission-ai/openspec@latest validate --all --strict` | Same, plus the code gates if the change also touches code |
| Docs only | `git diff --check`; `git diff --no-index --check /dev/null <new-file>` for untracked files; read the rendered diff | No code gate; still review the diff |
| CI or config only | Validate the specific file; run the affected CI job or its exact local equivalent | Full gates if the change can affect code |

Notes:

- The full gates are the acceptance gate, not the worker's narrow check. The worker is only required to run the narrow check; the Brain runs the full gate before acceptance. If D-10 applies and Docker is available, the worker may also run `./mvnw verify`, but the Brain still confirms it.
- Run the full gates on the base commit before dispatch. If the baseline is red, stop; do not ask the worker to "fix the baseline" inside an unrelated slice.
- `git diff --no-index --check /dev/null <new-file>` exits 1 for any difference, not only a whitespace error. Read the output: the file is clean only when there is no `whitespace error` line.
- This repository has no Spotless Maven plugin configured. Do not add one inside a slice; use the existing project formatting.
- For a bug, the first test is a failing reproduction test, per `openspec/config.yaml` `rules.tasks`.
- A docs-only change does not run the code gates. If any code file is touched, the change is no longer docs-only.

## 3. Evidence rules

- Every `PASS` in a report names the command and the decisive output line, or the test count and exit code.
- The Brain re-runs the decisive check and records the result. A report line without a command is not evidence.
- A reviewer may read CI output. A claim that "tests pass" without CI output or a re-run is not evidence (`AGENTS.md` section 5 step 6).
- `NOT VERIFIED` and `NOT MEASURED` are valid outcomes. Do not fill them with a guess.
- The durable evidence goes into the PR: status, commands and exit codes, AC mapping, review verdict, deviations and open risks. Raw logs stay outside git (D-12).

## 4. Commands for the pilot

The minimum evidence for one slice:

```bash
# 1. Scope
git status --porcelain -uall
git diff --stat
git diff --name-only

# 2. Narrow check (example; use the contract's exact command)
cd backend && ./mvnw test -Dtest=ExampleServiceTest

# 3. Full gate (Brain, or worker when D-10 applies)
cd backend && ./mvnw verify
cd frontend && npm run lint && npx tsc --noEmit && npm test && npm run build

# 4. Spec validity when OpenSpec artifacts change
npx @fission-ai/openspec@latest validate --all --strict

# 5. Whitespace for docs
git diff --check
```

## 5. What never changes

- The full backend and frontend gates above.
- The 80% JaCoCo service gate.
- The requirement that a fresh session reviews before the PR.
- The rule that the worker's report is not proof.
- The rule that a new STOMP destination, authorization change or migration needs its own review and, where required, an ADR.