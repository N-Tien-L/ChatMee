# Worker Slice Runbook

Status: **v1, documentation only.** This runbook is the working procedure for one bounded DeepSeek worker slice. `AGENTS.md` and `openspec/specs/` remain authoritative.

## 1. Roles

| Role | Who can play it | Owns | Must not do |
|---|---|---|---|
| **Owner** | The repository owner | Requirements, CM id, approval of the OpenSpec change, merge and deploy decisions | Delegate spec approval implicitly; accept a diff without a review verdict |
| **Brain / planner** | The owner or an agent the owner delegates | Writes the task contract, dispatches one worker, reads the diff, re-runs checks, commits on the ticket branch after its own diff review, records the verdict | Approve its own proposal; merge without permission; let a worker expand scope |
| **DeepSeek worker** | The DeepSeek model through OpenCode | One bounded slice: edit allowed files, run the narrow check (and the full backend gate when D-10 applies), write the report | Edit specs, `AGENTS.md`, CI, config, secrets or dependencies; push, merge, rebase or force; review its own work; claim `DONE` without evidence |
| **Reviewer / verifier** | A fresh session, different context, optionally a different model | `openspec-verify-change`, diff review against the delta specs, re-run the named tests, verdict | Edit code to make a check pass; accept the implementer's report as evidence |

The worker and the reviewer must never be the same session (`AGENTS.md` section 5 step 6).

## 2. Recorded owner decisions

- **D-9 — Worker commit:** the worker may commit on its own ticket branch with Conventional Commits and `Refs: CM-xxx`. It must not push, merge, rebase, amend someone else's commit or use `--force`. The Brain checks `git log` and the full diff before review.
- **D-10 — Worker full gate:** the worker may run `./mvnw verify` when Docker is available. Acceptance still requires the Brain to confirm the result (re-run or CI) and the frontend full gate. If Docker is unavailable, the worker runs the narrow check, reports `PARTIAL`, and the Brain runs `./mvnw verify`.
- **D-11 — Model and spend:** use the DeepSeek model/provider already configured in OpenCode. Verify the exact id at dispatch with `opencode models`; do not hard-code an unverified id. No fallback in the pilot. Cap: **USD 1.00 per slice**, monitored manually by the Brain; stop when reached.
- **D-12 — Storage:** raw contracts and reports stay outside git under `.agent-workflow/CM-xxx/` or `/tmp/opencode/`. The durable summary (status, commands and exit codes, AC mapping, verdict, deviations, `NOT VERIFIED`) goes into the PR and, when useful, `tasks.md` or `docs/plan/BOARD.md`. Never commit full logs or secrets.

## 3. Preconditions

- [ ] The owner approved the OpenSpec change and confirmed the CM id.
- [ ] The change has `proposal.md`, `design.md` and `tasks.md`; `openspec validate --all --strict` passes.
- [ ] The worktree is clean and based on `develop`; the ticket branch follows `feat/CM-xxx-...`, `fix/CM-xxx-...` or `docs/CM-xxx-...`.
- [ ] The full gates are green on the base commit. If the baseline is red, stop; do not ask the worker to fix an unrelated baseline.
- [ ] One writer per file. No other dispatch touches an overlapping path.
- [ ] The exact model id, auth and tool-calling are verified; the USD 1 cap is understood as a manual stop condition.
- [ ] The contract and report paths are known and outside git.

## 4. Flow

| Step | Action | Gate |
|---:|---|---|
| 0 | Owner approves the change and CM id. | `AGENTS.md` section 5 step 3 |
| 1 | Brain checks the worktree and baseline. | Clean tree, green baseline |
| 2 | Brain writes the task contract. | Spec basis, allowed paths, AC, tests, checks, stop conditions |
| 3 | Brain dispatches one worker in its own worktree. | One writer per file |
| 4 | Worker edits, runs the narrow check, commits if allowed by D-9, writes the report. | Diff inside allowed paths; real command output |
| 5 | Brain reads `git diff` and `git log`, checks the allowed paths, scans for secrets, re-runs the decisive check. | Any leak, secret or red check rejects the slice |
| 6 | Brain commits or confirms the worker's commit on the ticket branch. | Commit only on the ticket branch |
| 7 | Fresh reviewer runs `openspec-verify-change` and a diff review. | `PASS`, or `CRITICAL`/`WARNING`/`SUGGESTION` with `file:line` |
| 8 | Brain (or an agent with permission) opens the PR after `PASS`; the owner approves the merge; archive after merge. | PR base `develop`; merge only with explicit permission |

The contract template is [`templates/task-contract.md`](templates/task-contract.md). The report template is [`templates/worker-report.md`](templates/worker-report.md).

## 5. Contract summary

The contract is a file, not a chat message. It contains:

- CM id, change name, branch and worktree.
- Goal and spec basis: capability path, requirement names and AC ids.
- Context to read first; no whole-repository read.
- Allowed paths (a whitelist) and forbidden paths/actions.
- Acceptance criteria and exact test names.
- Narrow checks, verbatim, in order.
- Report path, retry budget and stop conditions.
- Verified model/provider or `NOT VERIFIED`.

If the slice cannot be completed inside the allowed paths, the worker stops and names the file it needed. It does not edit an adjacent file.

## 6. Retry and stop conditions

- A **fix** is any edit after a failed check.
- Maximum **two fixes**, then `BLOCKED`.
- Do not restart the slice, rewrite the report to hide a failure, or re-run the same command hoping for a different result.
- Stop and report `BLOCKED` if:
  - the requirement is ambiguous or conflicts with an existing test;
  - the slice needs a new dependency, API, STOMP destination, authorization rule, data-model change or migration;
  - the baseline is red or the worktree contains someone else's changes;
  - two fixes have failed;
  - the USD 1 cap is reached or the model cannot call tools.

## 7. Safety

All forbidden actions in `AGENTS.md` section 7 apply unchanged. Read that section before dispatch; this runbook does not restate it. The task contract copies only the slice-specific restrictions: allowed paths, tests, commit policy and report path.

Two workflow-specific reminders:

- Raw reports stay outside git (D-12) and must not contain secrets or full logs.
- Push only the ticket branch, only after a fresh review returned `PASS`; open the PR into `develop`; merge only with explicit owner permission.

## 8. Review, PR and archive

The reviewer uses a fresh session and does not edit code. The review basis is the delta specs, `proposal.md`, `design.md`, `tasks.md`, `openspec/specs/`, the diff, `AGENTS.md`, `docs/adr/` and `docs/design/`. The implementer's report is not evidence by itself.

The PR follows `AGENTS.md` section 6 and `.github/pull_request_template.md`. Include the review verdict, the commands with results, the AC ids and the test names. Archive only after the merge, with `openspec-archive-change`.

## 9. Pilot

After this workflow is merged, run one small, low-risk slice in a separate ticket. Prefer a docs-only or single-unit-test slice with no auth, WebSocket, data-model or dependency change. Record first-pass acceptance, wall-clock time, spend, defects and review findings. Do not add a wrapper, sandbox, verifier agent, MCP or parallel workers until that measurement exists.