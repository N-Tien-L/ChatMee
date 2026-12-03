# OpenSpec in ChatMee

Set up on 2026-12-03 (CM-121) with OpenSpec 2.3.0, schema `spec-driven`, for Claude Code, Codex and Antigravity. Workflows: propose, explore, apply, update, sync, verify, archive. They are set in the machine-wide OpenSpec config (`openspec config list`: profile `custom`); on a new machine run `npx @fission-ai/openspec@latest config set profile custom`, then `config set workflows '["propose","explore","apply","update","sync","archive","verify"]'`, then `update`.
Project rules for agents live in `config.yaml` (injected into every OpenSpec instruction) and in `AGENTS.md`.

## Layout
| Path | What it holds |
|---|---|
| `specs/<capability>/spec.md` | Current requirements: the source of truth |
| `changes/<change>/` | A proposed change: `proposal.md`, `design.md`, `tasks.md`, and delta specs under `specs/` |
| `changes/archive/` | Applied and merged changes |
| `config.yaml` | Project context and per-artifact rules |

Decisions stay in `docs/adr/`, technical design in `docs/design/`. `docs/specs/` is frozen history.

## Baseline conversion (2026-12-03)
- One legacy SPEC became one capability (mapping in `docs/README.md`). Specs were not merged into each other. Where a legacy spec's own amendment section superseded an AC (SPEC-002 §10, SPEC-003 §10), the requirement applies that amendment and names the amending AC (for example AC-002-7 now says the owner may leave, per AC-009-24); fully superseded ACs are listed in the Purpose section.
- Every requirement name keeps its legacy AC id (`AC-015-2 ...`); scenarios name the tests from the legacy `-> Test:` lines. Cross-check on 2026-12-03: all 131 legacy AC ids appear; 295 of 298 legacy test names appear, and the 3 missing belong to the superseded AC-002-5. Baseline scenarios built from edge-case tables have no test names, because the legacy specs had none.
- AC-002-5 (superseded by SPEC-009) and AC-008-12 (release gate) are recorded only in the Purpose sections. SPEC-010 (Draft) was not converted.
- "Status:" notes in requirement bodies are copied from the legacy specs and can lag the code; the legacy files for SPEC-013/014/015 still said "evidence pending" although CM-112 and CM-114..118 are merged.
- The conversion was done by an agent: the owner should review fidelity before this becomes authoritative (merging the CM-121 PR is that approval).

## Daily use
- New work: `/openspec-propose <idea>` (Claude Code, Antigravity) or `$openspec-propose` (Codex). Thinking first: `/openspec-explore`.
- Implement: `/openspec-apply-change <change>`; the implementing agent stops when the done gates pass.
- Review in a **fresh session** (new terminal or `/clear`, another model welcome): `/openspec-verify-change <change>` plus `/code-review` on `git diff develop...HEAD`. Basis and handoff prompt: `AGENTS.md` section 5, step 6.
- Finish: `/openspec-archive-change <change>` after the review passed and the PR merged to develop.
- Check: `npx @fission-ai/openspec@latest validate --all --strict`; overview: `npx @fission-ai/openspec@latest list --specs` or `view`.
- Skills for Claude Code are generated into `.claude/skills/` (gitignored). In a fresh checkout or worktree run `npx @fission-ai/openspec@latest update` once. Codex and Antigravity read the committed `.agents/skills/`.

## Open changes
- `upgrade-backend-jdk` (CM-122): proposal ready, target JDK 25 decided (design.md D-1); next step is apply in a fresh session.
