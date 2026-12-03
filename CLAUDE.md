@AGENTS.md

## Claude-specific notes
- Treat `openspec/specs/` as the source of truth for requirements, and `docs/adr/` and `docs/design/` for decisions and technical design (AGENTS.md §1). `docs/specs/` is frozen history.
- For spec-driven work use the OpenSpec skills (`/openspec-propose`, `/openspec-apply-change`, `/openspec-verify-change`, `/openspec-archive-change`, `/openspec-explore`). Never review a change in the session that implemented it (AGENTS.md section 5, step 6). They live in `.claude/skills/`, which is gitignored: in a fresh checkout or worktree run `npx @fission-ai/openspec@latest update` first.
- Keep your conversation context as small as possible to conserve resources.
- Do not invent implementations; strictly follow the ticket constraints and ACs.
- Write your final execution report to the REPORT file defined in the ticket prompt.

<!-- claude-reflect: learned rules (saved from the band; edit freely) -->
## Learned rules
- Write PR descriptions as concise as possible without losing information, using plain wording readable by both humans and AI agents.
- Treat ChatMee as a chat app; keep moments and community features out of current scope, and design for VPS plus managed services like Neon and Upstash.
<!-- end claude-reflect -->
