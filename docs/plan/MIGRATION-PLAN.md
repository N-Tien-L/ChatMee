# ChatMee migration plan: Next.js → Vite SPA, MongoDB → PostgreSQL

> **Status (2026-12-03): draft, not final.** The facts below were overtaken after the plan was written. They win over the text further down.
> - **Ticket ids moved.** CM-121 is the OpenSpec setup (PR #42) and CM-122 is the JDK upgrade. CM-123 is the Phase 0 docs (ADR-0009, ADR-0010, data model). The migration tickets below shift to CM-124 and later.
> - **Phase 0 step 1 is done.** PRs #31–#34 merged on 2026-11-04 and reached main with #35, so reply and reactions already exist. Before the freeze, only dependabot #40/#41 are left.
> - **SPEC-016 is replaced by OpenSpec changes.** The work becomes `openspec/changes/migrate-to-postgres` and `openspec/changes/migrate-to-vite-spa`. Storage clauses that name Mongo (AC-015-2, SPEC-009 storage, AC-012-1, the SPEC-008 room-list budget) change through `MODIFIED` deltas.
> - **Java:** the "stays Java 17" constraint is lifted. CM-122 moves the backend to JDK 25 before Track A starts, and re-baselines `bench/perf-baseline`.
> - **Review points to fold in** (review of 2026-12-03):
>   - Boot 4 starters (`spring-boot-starter-flyway`, `spring-boot-starter-data-jpa-test`);
>   - the circular FK between `rooms.last_message_id` and `messages`;
>   - a per-room `seq` for the cursor;
>   - no duplicate-key catch inside a transaction;
>   - `fallbackExecution` on after-commit events;
>   - JPA entity rules;
>   - ids become opaque strings;
>   - `message_reactions.room_id`;
>   - a release split into SPA and backend;
>   - a rollback window that keeps Atlas running.

## Context
ChatMee started as a free-tier CV project: Next.js on Vercel, Spring Boot on Render, MongoDB Atlas, and Upstash Redis.
On 2026-11-04 the owner decided to make it a serious product. Planned features: networking, group calls, and shared photo/video moments.
Two choices made only to ship for free no longer fit:
- **Next.js.** Every screen is behind login, so SSR and SEO add nothing.
  - The exploration confirmed the app is already client-side. No server component fetches data.
  - Next only supplies routing, fonts, metadata, a cookie-check `proxy.ts`, and dev rewrites.
  - About 78% of the 15.6k LOC moves over unchanged: `lib/`, `hooks/`, and 64 of the 79 components.
- **MongoDB.** The data is relational: users, rooms, memberships, messages, requests, blocks, and reports.
  - ADR-0005 replaced transactions with guarded `$inc`, compensation steps, retry loops, and duplicate-key catches.
  - Those are the flows (join, accept invite/DM, owner leave, DM request slot) that PostgreSQL transactions and constraints solve directly.

**Owner decisions (2026-11-05):**
- Frontend: **Vite + React 19 SPA, with TanStack Router and TanStack Query**. Keep Zustand for realtime and UI state.
- Production data: **fresh start**. No ETL; archive Atlas, then retire it.
- Data access: **Spring Data JPA (Hibernate) with Flyway SQL migrations**. Native SQL on hot paths.

**Constraints:**
- The backend runs Java 25 (CM-122) / Spring Boot 4.1. Redis stays (presence, rate limit, ws-token).
- The REST, STOMP and cursor contracts stay unchanged for the client. The cursor is opaque, so its internals may change.
- Next free ids: **CM-121, SPEC-016, ADR-0009**. CM-120 is taken by commit `5015bdf`.
- Per the re-architecture walkthrough, the owner drafts the ADRs and the data model first, and Claude reviews them as a senior architect.
- Hosting is being decided in a separate deploy-cost session. This plan only requires:
  - static hosting for `dist/`;
  - a same-origin proxy for `/api`, `/oauth2`, `/login/oauth2` and `/logout`, plus an SPA fallback;
  - a managed PostgreSQL that the backend reaches privately.

## Phase 0: decisions and docs (before any code)
1. **Land or park the open v0.2 PRs #31–#34** (reply CM-114/115/117, reactions CM-118) on develop first.
   - This way the PostgreSQL schema covers the approved SPEC-014 `replyTo` and SPEC-015 `reactions` from day one.
   - Feature freeze during the migration.
2. **SPEC-016 "Platform migration"** (from `docs/specs/_TEMPLATE.md`). Its ACs:
   - API and WS contracts unchanged;
   - all existing spec ACs still pass;
   - data reset is accepted;
   - performance no worse than `bench/perf-baseline/results/summary.md`.
3. **ADR-0009 "PostgreSQL + JPA + Flyway"**, from `docs/adr/0000-template.md`.
   - It supersedes ADR-0001 and ADR-0005, and records why the compensation patterns are removed.
4. **ADR-0010 "Client-side SPA: Vite + TanStack Router/Query"**, which records the reasoning above.
5. **Rewrite `docs/design/data-model.md`** as the relational model and DDL (it also documents `users`, which the current doc lacks).
   - Update `docs/README.md` (the index is stale), the `AGENTS.md` stack and commands, and the README architecture section.

## Track A: PostgreSQL (critical path)

### Schema design (Flyway `V1__baseline.sql`, PostgreSQL 18)
| Table | Notes |
|---|---|
| `users` | uuid PK; unique (provider, provider_id); `name` gets a pg_trgm GIN index for ILIKE search; created_at/updated_at timestamptz. Drop the unused `roles` and `emailVerified`. |
| `rooms` | type, name, description, created_by FK, max_participants, `member_count` with `CHECK (member_count >= 0 AND (max_participants <= 0 OR member_count <= max_participants))`. The 4 `settings` fields become columns. state, is_active/deleted_at, last_activity_at, `last_message_id` FK (replaces the embedded lastMessage). `member_key` gets a partial unique index (DMs, active only). pg_trgm on name. |
| `room_members` | (room_id, user_id) PK or unique; role; joined_at; last_read_at; hidden_at. Index on user_id. FKs with ON DELETE CASCADE from rooms. |
| `messages` | uuid PK; room_id FK; `sender_id` nullable FK plus `CHECK (type='SYSTEM') = (sender_id IS NULL)`, replacing the `"SYSTEM"` literal. Index (room_id, created_at DESC, id DESC); partial unique (room_id, sender_id, client_message_id). reply_to snapshot columns per SPEC-014. Drop `attachments`. |
| `message_reactions` | unique (message_id, user_id), per SPEC-015 |
| `membership_requests` | Partial unique (room_id, target_user_id) WHERE status='PENDING'; existing query indexes plus (status, expires_at) for the expiry job |
| `user_blocks` | PK (blocker_id, blocked_id), reverse index |
| `reports` | unique (reporter_id, target_type, target_id). target_id is polymorphic, so it has no FK. |

**Design rules (ADR-0009):**
- **Ids:** uuid columns with app-generated UUIDv7, verified against the Hibernate version in Boot 4.1. Entities with assigned ids implement `Persistable`, so `save` does not SELECT then merge.
- **Timestamps:** `timestamptz`, with `Instant` truncated to microseconds on write. The cursor (`service/MessageCursor.java`) encodes microseconds plus the id, which fixes the millisecond-truncation page-skip risk.
- **JPA settings:** `ddl-auto=validate`, `open-in-view=false`, Flyway owns the schema.
- **Transactions replace compensations:**
  - `@Transactional` on use-case methods. Seat reservation is a single guarded `UPDATE … RETURNING`, or a room row lock, with the CHECK constraint as the backstop.
  - WS and system events go out **after commit** (`@TransactionalEventListener(AFTER_COMMIT)`).
- **Idempotent inserts use `INSERT … ON CONFLICT DO NOTHING/UPDATE … RETURNING`** (native queries), not catching `DuplicateKeyException` inside a transaction. Applies to clientMessageId, the OAuth user upsert, blocks, reports, and the DM memberKey.

### Tickets (each keeps `./mvnw verify` green; merge to develop one at a time; prod stays on main until cutover)
- **CM-121, foundation:**
  - Add `spring-boot-starter-data-jpa`, `flyway-core` + `flyway-database-postgresql`, the `postgresql` driver, and `testcontainers-postgresql`.
  - Add the V1 schema, a `postgres:18` service in `compose.yaml`, a `PostgreSQLContainer` with `@ServiceConnection` in `backend/src/test/java/com/lnt/chatmee/support/ContainersConfig.java`, and datasource/Hikari/JPA properties per profile.
  - Add a schema IT (Flyway migrates; the constraints reject bad rows).
  - Mongo stays live.
- **CM-122, leaf aggregates.** Move `User`, `UserBlock` and `Report` to `@Entity` plus JPA repositories:
  - `UserRepository` search becomes ILIKE with an explicit ORDER BY, handling an empty NOT IN.
  - `CustomOAuth2UserService` uses an atomic upsert and refreshes profile fields, which also fixes the null `createdAt`.
  - `BlockService` and `ReportService` use the ON CONFLICT paths.
  - Port the `@DataMongoTest` slices to `@DataJpaTest` with Testcontainers (no H2).
- **CM-123, conversation core: entities and repositories.**
  - Move `ChatRoom`, `Participant`, `Message`, `MembershipRequest` (plus reactions if landed) to JPA.
  - Port the queries:
    - keyset history with limit+1;
    - one aggregated unread-count query instead of the N+1 in `ChatRoomService.toResponses`;
    - `$max` read marker becomes `GREATEST`;
    - hide/unhide;
    - role compare-and-set;
    - conditional state updates.
  - Services keep their current logic, so behaviour stays identical.
  - Repoint `MessageRepository` away from `org.bson.ObjectId`.
- **CM-124, transactional rewrite.** Replace the ADR-0005 compensations with transactions and after-commit publishing:
  - `ParticipantService.insertMember`;
  - `InvitationService.accept` / `reopenAccepted`;
  - `DirectMessageRequestService.open` / `acceptPending`;
  - `ChatRoomService.leaveAsOwner` (drop the 5-retry loop);
  - `MessageService` claim/release request slot.
  - Must keep: `RoomMembershipIT` (20 threads into capacity 10 gives exactly 10), `RoomOwnershipIT`, the concurrent clientMessageId test, and JaCoCo 80% on `service*`.
- **CM-125, remove Mongo:**
  - Remove the dependencies, `config/MongoConfig`, `spring.mongodb.*`, and the mongo compose service.
  - `E2eApplication` starts Postgres instead.
  - Rewrite `PersistencePropertyBindingTest`. In `.env.example`, replace `MONGO_URI_*` with `DATABASE_URL`/`SPRING_DATASOURCE_*`.
  - The frontend `lib/utils/messageUtils.ts` ObjectId tie-break becomes a plain id compare.
- **CM-126, performance check:**
  - Rerun `bench/perf-baseline` (series a/b/d) against the Mongo baseline.
  - EXPLAIN the hot queries: history, unread, and the per-frame membership checks in `RoomSubscriptionInterceptor` / `AuthChannelInterceptor`.
  - Size the Hikari pool.
  - Record the results in SPEC-016.

## Track B: Vite + TanStack SPA (runs in parallel; no backend change)
- **CM-127, shell migration (in place in `frontend/`):**
  - Add `vite.config.ts` and merge `vitest.config.mts` into it (moving to Vitest 4 puts app and tests on one Vite).
  - Dev server on port 3000 with `strictPort`, because backend `app.client.url` drives CORS, WS Origin and the OAuth redirects. Use `server.proxy` for `/api`, `/oauth2`, `/login/oauth2` and `/logout`.
  - `index.html` takes over metadata, viewport, the theme boot script and the favicon. `@fontsource` packages provide the 4 font CSS variables. `main.tsx` sets up the providers.
  - TanStack Router (file-based, typed) with these routes:
    - `/` (landing, with `React.lazy` replacing the 4 `next/dynamic` calls);
    - `/login` with typed search `reason|error|signedOut`;
    - an `_authed` layout whose `beforeLoad` calls `/auth/me`, replacing `AuthGate` and `proxy.ts`. It holds StompProvider and SidebarProvider for `/dashboard` (typed search `roomId`) and `/profile`.
  - Keep URLs identical. Mounting StompProvider in the shared layout also stops the WS disconnect on `/profile`; flag this behaviour change in the PR.
  - Code changes:
    - Swap `next/link` and `next/navigation` in 15 components (the `{scroll:false}` option goes away).
    - `NEXT_PUBLIC_WS_URL` becomes `VITE_WS_URL`.
    - Remove `next.config.ts`, `proxy.ts`, `middleware.test.ts`, `next-env.d.ts` and the Next agent notes in `frontend/AGENTS.md` / `CLAUDE.md`.
    - Drop the dead `tailwind.config.ts` and `tailwindcss-animate`.
    - Replace `eslint-config-next` with typescript-eslint + react-hooks + react-refresh, keeping the custom rules.
    - Update the 10 tests that mock `next/navigation` to use a router test helper.
- **CM-128, E2E harness and CI:**
  - `tests/e2e/run-local.mjs` and `run-preview.mjs` switch to `vite build` / `vite preview`. `check-artifact.mjs` scans `dist/`.
  - The Node proxy is kept as is: it already mirrors the production routing.
  - `frontend-ci.yml` and `e2e-ci.yml` updated. `vercel.json` (or the chosen host config) narrows `/login/:path*` to `/login/oauth2/:path*` and adds the SPA fallback.
- **CM-129..131, adopt TanStack Query for server state.** This comes after the shell reaches parity, one resource group per ticket. Zustand keeps presence, typing, drafts, theme and UI.
  - CM-129: discover rooms, user search, profile, blocks. These are page-number paging, which suits `useQuery` / `keepPreviousData`.
  - CM-130: room list and inbox. WS `/user/queue/events` writes into the query cache with `setQueryData`, replacing the revision/epoch guards in `chatRoomsStore`. Reconnect invalidates the queries.
  - CM-131: message history with `useInfiniteQuery` over the cursor, live append and tempId reconciliation through the cache. Replaces the module cache in `hooks/useRoomMessage.ts`.

## Cutover and release
1. Both tracks are merged on develop and all gates are green.
2. Run a local full-stack smoke: `docker compose --profile full up` (postgres + redis + backend) and the SPA dev server. Then give the owner the browser checklist from `docs/audit/PROJECT_REVIEW_GUIDE.md` (OAuth login, rooms, two-tab chat, load older, leave/delete revocation).
3. Owner tasks:
   - provision managed PostgreSQL and set its secrets;
   - point static hosting at `dist/`;
   - take an Atlas snapshot/mongodump, then archive.
4. Merge into main and deploy backend and frontend together. Users sign in again; this is announced as a data reset.
5. Retire Atlas once production has been stable for about a week.

## Verification
- **Backend:** `./mvnw verify`, with Testcontainers Postgres and Redis, the Flyway schema IT, the repository slices, the concurrency ITs, and JaCoCo ≥ 80% on services.
- **Frontend:** `npm run lint && npx tsc --noEmit && npm test && npm run build`.
- **End to end:** `npm run test:e2e` (the current 34/36 suite) against the Vite build and the Postgres backend.
- **Performance:** the `bench/perf-baseline` comparison recorded in SPEC-016.
- **Manual:** the smoke and owner browser checklist above before the main merge.

## Follow-ups (out of scope, note only)
- Move entities into the target `domain/` package layout.
- Spring Session JDBC/Redis and a multi-instance broker relay. ADR-0008 and D-11 still assume one instance.
- Cache the per-frame membership checks.
- Prerender the landing page `/`, or split it into a marketing site.
- Pick hosting and the edge (the separate deploy-cost session).
- Self-host the emoji picker data.
