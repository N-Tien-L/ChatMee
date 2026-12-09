# Tasks

## 1. Add the workflow index

- [x] 1.1 Create `docs/agent-workflow/README.md` with the purpose of the directory, the status of the workflow (v1, documentation only), and links to the runbook, verification matrix and templates. Add a CM-134 discovery reference. Verify: every link resolves to a file in the repository; if CM-134 is not merged yet, use a plain CM-134 reference instead of a broken link.

## 2. Add the runbook

- [x] 2.1 Create `docs/agent-workflow/runbook.md` with the owner/Brain/worker/reviewer roles, the dispatch and acceptance flow, the two-fix retry cap, the stop conditions and the decision rights. Verify: it references `AGENTS.md` sections 2, 5 and 7 instead of restating every rule, it records D-9 (worker may commit on its ticket branch), D-10 (worker may run `./mvnw verify`), D-11 (current OpenCode DeepSeek model, USD 1 per-slice cap) and D-12 (raw files outside git, summary in the PR).

## 3. Add the verification matrix

- [x] 3.1 Create `docs/agent-workflow/verification.md` with narrow checks by slice type and the unchanged full done gates. Verify: the backend commands name `./mvnw verify` and the frontend commands name `npm run lint && npx tsc --noEmit && npm test && npm run build`; the JaCoCo 80% service gate and the Docker/Testcontainers requirement are recorded.

## 4. Add the task contract template

- [x] 4.1 Create `docs/agent-workflow/templates/task-contract.md` from the reviewed template at `openspec/changes/agent-workflow-v1/templates/task-contract.md`. Verify: it contains every field listed in `design.md` D-3 and a short example for a backend slice and a frontend slice.

## 5. Add the worker report template

- [x] 5.1 Create `docs/agent-workflow/templates/worker-report.md` from the reviewed template at `openspec/changes/agent-workflow-v1/templates/worker-report.md`. Verify: it contains the `DONE`/`PARTIAL`/`BLOCKED` status, confidence, files changed, command and exit code, AC mapping, deviations and `NOT VERIFIED` sections.

## 6. Check consistency

- [x] 6.1 Read the four new documents together and remove duplicated normative rules; the runbook points to `AGENTS.md`, and the verification document points to the real package scripts. Verify: a rule appears in one place only, except for the short cross-references.
- [x] 6.2 Confirm no file outside `docs/agent-workflow/` was changed, except the `/.agent-workflow/` line in `.gitignore`, and that `AGENTS.md`, `openspec/specs/`, project code, CI, scripts and dependencies are untouched. Verify: `git status --porcelain -uall` lists only the new workflow files, this change directory and `.gitignore`.
- [x] 6.3 Add `/.agent-workflow/` to `.gitignore` under the local scratch section. Verify: `git check-ignore -v .agent-workflow/example.md` reports the new rule.

## 7. Docs-only validation

- [x] 7.1 Run `npx @fission-ai/openspec@latest validate --all --strict`. Verify: exit 0 and the change is valid with `skip_specs: true`.
- [x] 7.2 Run `git diff --check` for tracked changes and `git diff --no-index --check /dev/null <file>` (or a trailing-whitespace scan) for new files. Verify: no whitespace errors.
- [x] 7.3 Record in the PR why the code done gates are not applicable: this change touches no code or dependency, and the only config change is the `/.agent-workflow/` line in `.gitignore`. If any code file is touched, stop and treat the change as a code change that must run both done gates.

## Workflow follow-up

These are process steps, not implementation tasks of this change:

- A fresh session reviews the change with `openspec-verify-change` and a diff review against `proposal.md`, `design.md` and `tasks.md`. The reviewer reports only and does not edit code.
- Open the PR into `develop` after the review returns `PASS`, link CM-135 and CM-134, and archive the change after the merge with `openspec-archive-change`.
- Plan the one-slice pilot as a separate ticket. Do not add a wrapper, sandbox, custom agent or model configuration in this change.