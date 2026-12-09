# Design

## Context

- The CM-134 discovery compared the ScreenMentor workflow with current ChatMee rules. Its main finding: ChatMee already has the right gates (OpenSpec, owner approval, fresh-session review, full done gates) but lacks a small, file-based contract and report for a worker slice.
- `AGENTS.md` section 5 defines the workflow: propose, owner approval, apply, fresh-review, PR, archive. Section 7 defines the forbidden actions.
- `openspec/config.yaml` requires English artifacts and names the test for each new or modified scenario.
- A worker can only be useful if its scope is a whitelist, its checks are exact, and its report points to commands that were actually run.
- This change is documentation only. It does not add a wrapper, sandbox, agent, MCP server or model configuration.

## Goals / Non-Goals

**Goals:**

- Provide one reviewed package for a controlled pilot: runbook, verification matrix, task contract and worker report.
- Keep `AGENTS.md` and `openspec/specs/` untouched.
- Make scope, acceptance criteria, narrow checks and stop conditions explicit before dispatch.
- Make the worker's report useful to a reviewer without trusting the worker's prose.
- Keep the full ChatMee done gates exactly as they are.

**Non-Goals:**

- Automating dispatch or verification.
- Sandboxing the worker or isolating its network.
- Running a model or spending money.
- Changing the product, its APIs, its data model or its tests.
- Replacing OpenSpec, `AGENTS.md` or the fresh-session review.

## Decisions

### D-1 Workflow v1 is process documents, not automation

The first version is a runbook and two templates. A wrapper is only justified after a pilot shows that the process works. This keeps the review surface small and avoids committing to a harness before the owner has measured it.

### D-2 One worker, one slice, one worktree, one writer per file

The default is one worker. A slice is bounded by an explicit allowed-path list. Parallel workers are not part of v1; if they are ever allowed, they need disjoint allowed sets and separate worktrees.

### D-3 The task contract is a file

The contract is written before dispatch and contains at least:

| Field | Purpose |
|---|---|
| Task ID and OpenSpec change | Ties the slice to a CM id and a change |
| Goal | One user-visible outcome |
| Spec basis | Capability path, requirement names, AC ids |
| Tasks basis | The `tasks.md` lines the slice completes |
| Context to read first | Exact files, existing tests, prior failures |
| Allowed paths | The whitelist enforced after the run |
| Forbidden paths/actions | Specs, `AGENTS.md`, CI, config, dependencies, deletes, pushes/force (commit is allowed by D-9) |
| Acceptance criteria | Observable statements copied from the delta spec |
| Tests to add/change | Exact `Class#method` names |
| Narrow checks | Commands, verbatim, in order |
| Report path | Exact output path |
| Retry budget | Two fixes, then `BLOCKED` |
| Stop conditions | What must stop the worker instead of a guess |

### D-4 The report is evidence, not a completion claim

The report uses `DONE`, `PARTIAL` or `BLOCKED`, a confidence level, the files changed, the commands run with exit codes, the AC mapping, deviations and `NOT VERIFIED` items. The Brain and the reviewer re-run the decisive check; a report line without a command is not evidence.

### D-5 Verification keeps the existing full gates

The verification document lists narrow checks by slice type, but acceptance still requires:

```bash
# backend
./mvnw verify

# frontend
npm run lint && npx tsc --noEmit && npm test && npm run build
```

The backend `verify` includes Surefire, Failsafe and the JaCoCo 80% service coverage gate, and needs Docker for Testcontainers. No `-DskipTests`, `@Disabled`, loosened lint or weakened typecheck is allowed. A docs-only change follows the documented exception; it does not change the code gates.

### D-6 Safety is a reference to AGENTS.md, not a second rulebook

The runbook points to `AGENTS.md` section 7 for secrets, production endpoints, destructive operations, migrations, WebSocket authorization, dependencies and commit/push/PR. It does not restate every rule, so there is only one place to update when a rule changes.

### D-7 Templates live in the change first, then in `docs/agent-workflow/templates/`

The reviewed templates are attached under `openspec/changes/agent-workflow-v1/templates/`. The apply phase copies them to `docs/agent-workflow/templates/` and adds the index. The docs copy is the working template; the change copy is a review artifact. This lets the owner review the exact text before it becomes the working convention.

### D-8 A pilot is the next ticket, not part of this change

After this change is merged, a separate ticket runs one small, low-risk slice and records first-pass acceptance, wall-clock time, spend and defects. A wrapper, sandbox, verifier agent, MCP or parallel workers are only considered after that measurement.

## Risks / Trade-offs

- **[Risk] Documentation drift.** The runbook can diverge from `AGENTS.md` or from the actual commands. Mitigation: the runbook references `AGENTS.md` instead of copying it, and the verification matrix names the real package scripts.
- **[Risk] The templates are not enforced.** A worker can ignore them. Mitigation: the Brain rejects a report that does not follow the template; enforcement by tooling is a later phase.
- **[Resolved] The owner recorded D-9 to D-12 on 2026-12-10.** The apply phase follows those decisions and does not reopen them.
- **[Trade-off] More upfront writing per slice.** The contract takes time, but it is cheaper than reviewing an unbounded diff.
- **[Trade-off] No automation in v1.** Manual dispatch is slower for the first pilot, but it produces the evidence needed to justify a wrapper.

## Recorded owner decisions (2026-12-10)

### D-9 The worker may commit on its ticket branch

The worker may commit on its own ticket branch, following `AGENTS.md` section 6: Conventional Commits with the footer `Refs: CM-xxx`. It must not push, merge, rebase, amend someone else's commit, or use `--force`. The Brain still checks `git log` and the diff before the fresh review, so the worker cannot hide a change behind a commit message.

### D-10 The worker may run the full backend gate

The worker may run `./mvnw verify` when Docker is available. This does not remove the acceptance gate: the Brain still confirms the full gate result by re-running it or by reading the PR's CI result, and the frontend full gate still applies. If Docker is unavailable, the worker runs the narrow check, reports `PARTIAL`, and the Brain runs `./mvnw verify` before acceptance.

### D-11 Use the current OpenCode DeepSeek model with a USD 1 pilot cap

The pilot uses the DeepSeek model/provider already configured in the owner's OpenCode session. The exact provider/model id is verified at dispatch with `opencode models`; it is not hard-coded in the workflow documents, and no endpoint or secret is committed.

The first pilot has a spend cap of **USD 1.00 per slice**. The cap is a manual stop condition in v1: the Brain monitors the OpenCode session cost and stops when the cap is reached. A wrapper may enforce it later. Fallback is off for the pilot; a fallback run must be explicit and logged.

If the model lacks tool-calling, the session cost cannot be read, or the cap is reached, stop and report; do not continue a loop.

### D-12 Store raw contracts and reports outside git, keep the summary in the PR

Raw contracts and reports live under `.agent-workflow/CM-xxx/` (gitignored) or `/tmp/opencode/` for the pilot. The durable evidence (status, commands with exit codes, AC mapping, review verdict, deviations and `NOT VERIFIED` items) goes into the PR description and, when useful, `tasks.md` or `docs/plan/BOARD.md`.

A raw report is a working artifact, not an audit record: a reviewer on another machine cannot read an untracked file. The Brain must put the decisive lines in the PR. Never commit full logs or any secret.

## Open questions

None. The owner recorded D-9 to D-12 on 2026-12-10. Apply may proceed.

## References

- `docs/agent-workflow/discovery.md` (CM-134) sections 2-8.
- `AGENTS.md` sections 2, 5, 6 and 7.
- `openspec/config.yaml` `rules` and `operations`.
- `.agents/skills/openspec-propose/SKILL.md` (planning boundary).
- `.agents/skills/openspec-apply-change/SKILL.md` (pause instead of narrowing).
- `.agents/skills/openspec-verify-change/SKILL.md` (completeness, correctness, coherence).