# ChatMee Agent Workflow

Status: **v1, documentation only.** This directory describes how one bounded DeepSeek worker slice is planned, dispatched, checked and reviewed. It does not replace `AGENTS.md`, OpenSpec or any product requirement.

## Authority

Read in this order:

1. `AGENTS.md` — repository rules, module boundaries, verification commands and forbidden actions.
2. `openspec/config.yaml` — artifact language, test naming and workflow guidance.
3. `openspec/specs/` — current requirements.
4. `docs/adr/` and `docs/design/` — decisions and technical design.
5. `docs/plan/ORCHESTRATION.md` — legacy runbook. For a worker slice, this directory supersedes its sections 3-8 until a separate docs cleanup happens.
6. This directory — the worker-slice process.

If a document here conflicts with `AGENTS.md` or `openspec/specs/`, the higher source wins. This directory does not change product behavior.

## Documents

| Document | Purpose |
|---|---|
| [`runbook.md`](runbook.md) | Roles, preconditions, dispatch and acceptance flow, retry cap, stop conditions and recorded decisions |
| [`verification.md`](verification.md) | Narrow checks by slice type, unchanged full done gates and evidence rules |
| [`templates/task-contract.md`](templates/task-contract.md) | Contract for one worker slice |
| [`templates/worker-report.md`](templates/worker-report.md) | Required worker report format |

The copies under `docs/agent-workflow/templates/` are the working templates; the copies in the change directory are review artifacts.

The discovery for this workflow is CM-134 (`docs/agent-workflow/discovery.md`, branch `docs/CM-134-agent-workflow-discovery`). It is not part of this branch until CM-134 is merged; until then, treat it as a plain CM-134 reference rather than a link.

## Quick start

1. The owner approves an OpenSpec change and confirms the CM id.
2. The Brain checks a clean worktree and a green baseline.
3. The Brain writes the task contract from the template.
4. One DeepSeek worker edits only the allowed paths, runs the narrow check and writes the report.
5. The Brain reads the diff, checks the allowed paths, scans for secrets and re-runs the decisive check.
6. A fresh reviewer runs `openspec-verify-change` and reviews the diff.
7. The owner decides the merge; the change is archived after the merge.

## Recorded decisions (2026-12-10)

- **D-9:** The worker may commit on its ticket branch; it must not push, merge, rebase or force.
- **D-10:** The worker may run `./mvnw verify` when Docker is available; the Brain still confirms the full gate.
- **D-11:** Use the DeepSeek model already configured in OpenCode, verify the exact id at dispatch, no fallback in the pilot, and a **USD 1 per-slice cap** monitored manually.
- **D-12:** Raw contracts and reports stay outside git (`.agent-workflow/` or `/tmp`); the durable summary goes into the PR and, when useful, `tasks.md` or `docs/plan/BOARD.md`.

## Out of scope for v1

- A dispatch wrapper or automated verification.
- A sandbox or network isolation.
- A custom verifier agent, MCP server or multi-worker parallelism.
- Model configuration or credentials in the repository.
- Any product, API, STOMP, data-model or dependency change.

The next step after this workflow is a separate one-slice pilot that measures quality, wall-clock time and spend.