# CM-135: Add the ChatMee agent workflow v1

## Why

CM-135. The CM-134 discovery (`docs/agent-workflow/discovery.md`) found that ChatMee has no file-based task contract, no worker report format and no ChatMee-specific verification matrix for a bounded DeepSeek worker. A free-form prompt is not reviewable: scope, acceptance criteria and stop conditions are lost, and a worker can silently expand a slice.

Why now: the owner wants to move from discovery to a controlled pilot. A small, reviewed process package must exist before any model is dispatched. This change is tooling and documentation only; it does not change product behavior.

## What Changes

- Add `docs/agent-workflow/README.md`: index and status of the workflow documents.
- Add `docs/agent-workflow/runbook.md`: owner/Brain/worker/reviewer roles, dispatch and acceptance flow, retry cap, stop conditions, and the decision rights from `AGENTS.md` section 5.
- Add `docs/agent-workflow/verification.md`: narrow checks by slice type, the unchanged full done gates, and the evidence rules.
- Add `docs/agent-workflow/templates/task-contract.md`: the file-based contract fields for one worker slice.
- Add `docs/agent-workflow/templates/worker-report.md`: the required report format with status, evidence, AC mapping, deviations and `NOT VERIFIED` fields.
- Add `/.agent-workflow/` to `.gitignore` for raw contracts and reports (D-12). This is the only configuration change.
- Do not modify `AGENTS.md`, `openspec/specs/`, project code, CI, scripts, dependencies or the legacy `docs/plan/ORCHESTRATION.md`.
- Do not add a dispatch wrapper, sandbox, custom agent, MCP server or model configuration. Those are later changes with their own approval and measurement.

Out of scope:

- Any code, API, STOMP, data-model, migration or dependency change.
- Any change to `openspec/specs/` or the OpenSpec schema.
- Any model call, spend, credential handling or provider configuration.
- A pilot dispatch. The pilot is a separate follow-up after this workflow is merged.
- Rewriting `docs/plan/ORCHESTRATION.md`. It is recorded as legacy in the discovery; a separate docs cleanup may follow.

## Capabilities

### New Capabilities

None. This is a tooling and documentation change, so `.openspec.yaml` sets `skip_specs: true`. No system behavior or requirement changes.

### Modified Capabilities

None.

## Impact

- **Documentation:** new files under `docs/agent-workflow/`; no existing document is edited.
- **Code and runtime:** none.
- **Dependencies and CI:** none.
- **Dependency:** CM-134 (the discovery at `docs/agent-workflow/discovery.md`) should be merged before this change so the index can link to it. If it is not merged, the index uses a plain CM-134 reference; this is not a hard blocker.
- **Owner decisions:** D-9 (worker commit), D-10 (worker full gate), D-11 (current OpenCode DeepSeek model, USD 1 per-slice cap) and D-12 (raw files outside git, summary in the PR) were recorded on 2026-12-10. Apply may proceed.
- **Follow-up:** a controlled one-slice pilot (separate ticket) measures quality, time and cost before any wrapper or sandbox is proposed.
- **References:** `docs/agent-workflow/discovery.md` (CM-134); `AGENTS.md` sections 2, 5 and 7; `openspec/config.yaml` `rules` and `operations`.