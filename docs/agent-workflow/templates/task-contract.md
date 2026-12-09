# Task Contract: <CM-xxx> / <slice>

> Copy this file for one worker slice. Fill every field. Remove the guidance in angle
> brackets before dispatch. The contract is a file, not a chat message.

## 1. Identity

- Task ID: `<CM-xxx>-<slice>`
- OpenSpec change: `<change-name>` (`proposal.md`, `design.md`, `tasks.md`)
- Branch: `<feat|fix|docs>/CM-xxx-<short-name>`
- Worktree: `<absolute path>`
- Brain/planner: `<name or model>`
- Worker model/provider: `<verified id, or NOT VERIFIED>`
- Commit policy: `D-9` (worker may commit on this branch; no push, merge, rebase or force)
- Review required: `yes`

## 2. Goal

<1-3 sentences. State the user-visible or system-visible outcome, not the files to edit.>

## 3. Spec basis

- Capability path: `openspec/specs/<capability>/spec.md`
- Requirements / AC ids: `<AC-...>`, `<AC-...>`
- Tasks basis: `openspec/changes/<change>/tasks.md` lines `<n>-<m>`
- Existing tests to read: `<path or Class#method>`

## 4. Context to read first

- `<exact file>`
- `<exact test file>`
- `<prior failure or review finding, if any>`

Do not read the whole repository. Read the files above and the one narrow check you must run.

## 5. Scope

### Allowed paths

- `<exact file or directory/>`

A trailing `/` means a directory prefix. The list is a whitelist, not a starting point.

### Forbidden paths and actions

- `openspec/specs/`, `AGENTS.md`, `CLAUDE.md`, CI workflows, project config, dependencies.
- `components/ui/*`, `mvnw*`, `.mvn/`.
- Deletes outside the allowed paths; `git reset --hard`; `git clean -fdx`; any `--force`; `rm -rf` outside the worktree.
- Reading, printing or committing `.env*` (except `*.example`) or any secret.
- Pushing, merging, rebasing or forcing by the worker; committing is allowed by D-9 but must follow `AGENTS.md` section 6.
- Any new STOMP destination, authorization change, data-model change or migration not named here.

## 6. Acceptance criteria

- `<observable statement copied from the delta spec>`
- `<observable statement>`
- `<full gate requirement for the change>`

### Tests to add or change

- `<Class#method_condition_expectedResult>`
- Do not edit an existing test unless this contract names it. If a test conflicts with the requirement, stop and report the conflict.

## 7. Verification

### Narrow check (worker runs verbatim, in order)

```bash
<command>
<command>
```

### Full gate

- Backend: `cd backend && ./mvnw verify`
- Frontend: `cd frontend && npm run lint && npx tsc --noEmit && npm test && npm run build`
- Docs-only: `npx @fission-ai/openspec@latest validate --all --strict` and `git diff --check`

State who runs the full gate: `worker` or `Brain`. If the worker has no Docker, the Brain runs `./mvnw verify`.

## 8. Report, retry and stop conditions

- Report path: `<exact path>`
- Retry budget: two fixes after a failed check, then `BLOCKED`.
- Stop and report `BLOCKED` if:
  - the slice cannot be completed inside the allowed paths;
  - the requirement is ambiguous or conflicts with an existing test;
  - a new dependency, API, STOMP destination, authorization rule, data-model change or migration is needed;
  - the baseline is red or the worktree is dirty with someone else's changes;
  - two fixes have failed.

## 9. Examples

### Backend slice

```text
Task ID: CM-135-backend-unit
Allowed paths: backend/src/main/java/com/lnt/chatmee/service/ExampleService.java,
               backend/src/test/java/com/lnt/chatmee/service/ExampleServiceTest.java
Narrow check: cd backend && ./mvnw test -Dtest=ExampleServiceTest
Full gate: Brain runs cd backend && ./mvnw verify
```

### Frontend slice

```text
Task ID: CM-135-frontend-unit
Allowed paths: frontend/lib/example.ts, frontend/lib/example.test.ts
Narrow check: cd frontend && npx vitest run lib/example.test.ts && npm run lint && npx tsc --noEmit
Full gate: Brain runs npm run lint && npx tsc --noEmit && npm test && npm run build
```