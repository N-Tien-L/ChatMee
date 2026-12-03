# AGENTS.md

Shared instructions for AI coding agents working in this repository. Read this file completely before doing anything.

## 1. Project Overview
ChatMee is a real-time chat application, consisting of:
- `backend/`: Java 17, Spring Boot 4.1, Spring Security 7 (OAuth2 login, session cookie), STOMP over WebSocket, MongoDB (Spring Data), Redis (presence, rate limit, pub/sub between instances).
- `frontend/`: Next.js 16 (App Router), React 19, strict TypeScript, Tailwind 4, shadcn/ui, Zustand, @stomp/stompjs.
- Deployment: backend runs via Docker on Render; frontend on Vercel (using rewrites as reverse proxy for `/api`, `/oauth2`, `/login`, `/logout`).

Authoritative documents (spec-driven with OpenSpec, `openspec/config.yaml`):
- `openspec/specs/<capability>/spec.md`: **current requirements** (source of truth). Converted 1:1 from `docs/specs/` on 2026-12-03; legacy AC ids (e.g. `AC-015-2`) are kept in requirement names.
- `openspec/changes/<change>/`: proposed changes (proposal, delta specs, design, tasks). A change replaces the old "SPEC draft + CM ticket" pair and carries the `CM-xxx` id.
- `docs/adr/` (architectural decisions) and `docs/design/` (technical design reference) stay where they are.
- `docs/specs/` is frozen history; do not edit it. Only SPEC-010 (Draft) still lives there.
- `docs/plan/` holds plans and the board, not requirements.

**When code and `openspec/specs/` conflict, consider the spec to be correct.** If you find the spec is wrong, stop and ask; do not "fix it to match" on your own. Main specs change only through an archived change that the owner approved.

## 2. Common Commands
```bash
# Local infrastructure
docker compose up -d                           # start mongo and redis
cp backend/.env.example backend/.env           # Fill in your OAuth client
cp frontend/.env.example frontend/.env.local

# Backend (backend/ directory)
./mvnw spotless:apply                          # format code (needs plugin)
./mvnw test                                    # unit test + slice test
./mvnw verify                                  # full integration test (requires Docker for Testcontainers)
./mvnw spring-boot:run -Dspring-boot.run.profiles=local
./mvnw test -Dtest=ChatRoomServiceTest#joinRoom_privateRoom_throwsForbidden

# Frontend (frontend/ directory)
npm ci
npm run lint && npx tsc --noEmit
npm test                                       # vitest
npm run dev                                    # http://localhost:3000, proxies to :8080
npm run build

# Specs (repository root; no global install needed)
npx @fission-ai/openspec@latest validate --all --strict   # specs and open changes
npx @fission-ai/openspec@latest list --specs              # capability inventory
npx @fission-ai/openspec@latest update                    # regenerate agent skills in a fresh checkout/worktree
```
A change is only considered "done" when `./mvnw verify` AND `npm run lint && npx tsc --noEmit && npm test && npm run build` both pass.

## 3. Module Boundaries (backend: `com.lnt.chatmee`)
> **This is the TARGET layout, reached gradually in phase 2.** The current code uses `config/ controller/ dto/ exception/ model/ repository/ security/ service/ util/`.
> Packages and types listed below (`web/`, `domain/`, `websocket/`, `UserPrincipal`, `@CurrentUser`, `RoomAuthorizationService`, `ChatMeeException`, `StompProvider`, ...) may NOT exist yet.
> Never reference or create them unless your ticket names them explicitly.

```text
config/        Spring configuration (Security, WebSocket, Redis, Mongo, OpenAPI). No business logic.
web/           REST controllers + request/response DTOs + mappers. Only calls services.
websocket/     STOMP controllers, ChannelInterceptors, session event handling.
domain/        entities (@Document), enums, policies (Room Type Strategies), domain exceptions.
service/       use cases, @Transactional, permission checks via RoomAuthorizationService.
repository/    Spring Data interfaces. Only services may call repositories.
security/      UserPrincipal, @CurrentUser resolver, RateLimitingFilter, WsTokenService.
```
Strict Rules:
- Controllers MUST NOT inject repositories.
- Entities MUST NOT be returned directly in APIs: always map to DTOs (records).
- User identity is retrieved from `Principal`/`@CurrentUser`, NEVER from the request body or payload.
- Any new STOMP destination must be added to `docs/design/websocket-protocol.md` and to the interceptor authorization rules.

Frontend:
```text
app/           routes (App Router). Do not call APIs directly in pages; go through stores/hooks.
components/    pure UI, receives props. components/ui is shadcn code: do not edit manually.
lib/api/       HTTP client (axios), one file per resource.
lib/realtime/  A SINGLE STOMP client for the whole app (StompProvider).
lib/stores/    Zustand stores.
lib/types/     shared types (generated from OpenAPI when possible).
```

## 4. Code Conventions
- Java: constructor injection (`@RequiredArgsConstructor`), `final` fields; use `record` for DTOs; do not catch `Exception` in services; business errors throw subclasses of `ChatMeeException` with `ErrorCode`; API errors return `ProblemDetail`.
- Validation: `jakarta.validation` (`@Valid` in controllers, `@Validated` in STOMP controllers).
- Time: use `Instant` (UTC), serialize as ISO-8601.
- Logging: SLF4J with parameters; DO NOT log tokens, session IDs, emails, or message contents; no emojis.
- Testing: `*Test` (unit, Mockito), `*WebMvcTest`, `*IT` (Testcontainers). Test names follow `method_condition_expectedResult`.
- TypeScript: no `any`; no `console.log` in committed code; hooks must have full cleanups.
- Naming must be in English, spelled correctly (presence, subscriber, etc.).

## 5. Workflow: propose → approve → apply → review → archive (OpenSpec)
1. **Propose**: create `openspec/changes/<change>/` with the `openspec-propose` skill (`/openspec-propose` in Claude Code and Antigravity, `$openspec-propose` in Codex). Name the change after the behaviour and put the `CM-xxx` id in the proposal. Requirement changes go in delta specs (`ADDED` / `MODIFIED` / `REMOVED`) against `openspec/specs/`; a tooling-only change sets `skip_specs: true`. Check with `npx @fission-ai/openspec validate <change> --strict`.
2. **Design**: if altering data models, WS protocols, authorization or architecture, update `docs/design/*` in the same change. For architectural choices, write an ADR in `docs/adr/` and link it from `design.md`.
3. **Approve**: the owner approves the proposal (merging the proposal PR, or an explicit "approved" in the ticket prompt) before any code is written.
4. **Apply**: implement `tasks.md` with the `openspec-apply-change` skill on branch `feat/CM-xxx-short-name`; for bugs, write a failing reproduction test BEFORE fixing.
5. **Test**: at least one test per scenario, named in the delta spec; run all verification commands (§2). When the done gates pass, the implementing agent STOPS and reports. It does not review its own work.
6. **Review (fresh context)**: a different session reviews the branch before the PR: a new terminal or `/clear`, never the session that wrote the code. A different model, for example Codex, is welcome. The reviewer:
   - runs `openspec-verify-change <change>` (`/openspec-verify-change`, `$openspec-verify-change` in Codex): completeness, correctness and coherence of the code against the change;
   - runs `/code-review` (or an equivalent diff review) on `git diff develop...HEAD`, against the rules of this file;
   - re-runs the tests named in the delta spec, or reads the CI result of the PR.

   **Review basis**: the delta specs (the yardstick), `proposal.md` (scope), `design.md` (decisions), `tasks.md` (completion), `openspec/specs/` (existing requirements must not break), the diff, this file, `docs/adr/` and `docs/design/`. **Not a basis**: the implementer's conversation, its own report, or a claim that tests pass without CI output or a re-run.

   The reviewer reports only and does not edit code. The result is PASS, or a list of CRITICAL / WARNING / SUGGESTION findings with `file:line`. Any CRITICAL sends the change back to Apply; WARNINGs are fixed or accepted by the owner. Handoff prompt:
   ```
   Review change <change> (CM-xxx) on branch feat/CM-xxx-..., against develop.
   1. /openspec-verify-change <change>
   2. /code-review on the diff develop...HEAD
   3. Re-run the tests named in the delta specs (or read the PR's CI result).
   Report only, do not edit code. Verdict: PASS, or CRITICAL/WARNING findings with file:line.
   ```
7. **PR**: follow §6 "Pull requests" and the template; link the change and `CM-xxx`, and include the review verdict.
8. **Archive**: after the merge to develop, `openspec-archive-change` folds the deltas into `openspec/specs/` and moves the change to `openspec/changes/archive/`.

## 6. Commit Conventions (Conventional Commits)
`<type>(<scope>): <short imperative English description>` with footer `Refs: CM-xxx`
- type: feat | fix | refactor | test | docs | chore | ci | build | perf | security
- scope: backend | frontend | ws | auth | rooms | messages | presence | infra | docs
- Example: `fix(ws): derive sender from STOMP principal instead of payload`

### Pull requests
Who may open a PR is set in §7. Whoever writes one follows these rules:
- **Form.** The title uses the commit format above, the base is `develop`, the text is in English, and the body follows `.github/pull_request_template.md`. Delete any section that does not apply; never leave "N/A".
- **Short, with nothing lost.** Aim for one screen. Write what changes in behaviour and why, not a file-by-file tour; the diff already shows the files. Do not repeat what the linked change (`openspec/changes/<change>/`) says: link it instead. Keep every fact a reviewer or deployer needs: AC ids and tests, review verdict, test counts, new dependencies and why, deploy order, owner actions, follow-ups.
- **Plain words.** Short sentences, one fact per bullet, common words. Explain a term the first time if a newcomer would not know it. State facts with numbers ("508 tests pass"), not adjectives ("works well").
- **Readable without the chat.** A person new to the ticket, or an agent with a fresh context, must understand the PR from its text and links alone. Never write "as discussed" or "see above". Name things exactly: file paths, endpoints, STOMP destinations, test names, ids (`CM-xxx`, `AC-015-2`, `ADR-0009`), so they can be searched.

## 7. Forbidden Actions
- Agents MAY commit only on their own ticket branch (`feat/CM-xxx-...`, `fix/CM-xxx-...`, `docs/CM-xxx-...`) inside their own worktree.
- Agents MAY push that branch (`git push -u origin <own-branch>`, never `--force`) and open a PR into `develop` with `gh pr create --base develop`, but only after the fresh-session review returned PASS (§5 step 6), following §6 "Pull requests". They may update their own open PR (new commits, description) to address review comments.
- Agents may merge a PR only when the owner explicitly permits that merge. Otherwise agents must NOT merge, approve, or close PRs, push to `main`/`develop` or to someone else's branch, open PRs into `main`, delete remote branches, or deploy.
- Explicit forbidden commands: `git push` to any branch other than your own ticket branch, `gh pr merge` without the owner's permission, `git reset --hard`, `git clean -fdx`, any `--force`/`-f` on git, `rm -rf` / `Remove-Item -Recurse` outside your worktree, `docker system prune`, `docker volume rm`, dropping/deleting databases, editing or printing `.env*` files (except `*.example`), `npm publish`, any curl/HTTP call to production URLs (`*.onrender.com`, `*.vercel.app`, MongoDB Atlas, Upstash), installing global tools, changing git config or credentials, touching other worktrees.
- Do not introduce classes, APIs or dependencies that the ticket does not name.
- DO NOT read, print, or commit secrets (`.env*` except `*.example`); do not add secrets to code, tests, or logs.
- DO NOT expose additional actuator endpoints, do not add new `permitAll` paths, do not disable CSRF or CORS, do not loosen WebSocket origins without an ADR.
- DO NOT edit `openspec/specs/` directly, or a legacy `docs/specs/` file, to "make it match" the code. Requirement changes go through an `openspec/changes/` proposal the owner approves. Stop and ask.
- DO NOT delete or rewrite failing tests just to make the build "green". No `@Disabled`, no `-DskipTests` in CI.
- DO NOT add new dependencies without stating the reason in the PR. Do not perform major version upgrades (Spring Boot 4, Next 16) outside a dedicated ticket.
- DO NOT manually edit `components/ui/*` (shadcn), `mvnw*`, `.mvn/`.
- DO NOT silently expand scope: only do what is in the ticket, note new findings in "Follow-ups".
