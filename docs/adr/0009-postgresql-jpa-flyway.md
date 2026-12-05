# ADR-0009: Use PostgreSQL with Spring Data JPA and Flyway as the primary store
- Status: Proposed (supersedes ADR-0001 and ADR-0005 once accepted)
- Date: 2026-12-03 · Deciders: @N-Tien-L
- Ticket: CM-123 (Phase 0 docs) · Plan: `docs/plan/MIGRATION-PLAN.md` · Data model: `docs/design/data-model.md`

## Context
ADR-0001 chose MongoDB for a free-tier CV project. On 2026-11-04 the owner decided to make ChatMee a real product,
and on 2026-11-05 chose PostgreSQL, Spring Data JPA (Hibernate) and Flyway, with a fresh production start (no ETL).

The data is relational: users, rooms, memberships, messages, reactions, requests, blocks and reports all point at
each other by id. ADR-0005 kept membership consistent without transactions. That cost is now visible in the code:
- a guarded `$inc` seat counter plus a compensation step when the participant insert fails;
- `InvitationService.accept` and `DirectMessageRequestService` set a request back to `PENDING` when a later step fails;
- `ChatRoomService.leaveAsOwner` promotes, deletes conditionally, then reverts the promotion, inside a 5-retry loop;
- `MessageService` claims and releases the DM request-message slot on the room document;
- duplicate-key catches stand in for "insert if absent" (clientMessageId, blocks, reports, DM pair).

Each of these leaves a window where a crash or a lost race leaves state half-written (ADR-0005 "Consequences").
PostgreSQL transactions, foreign keys and CHECK constraints remove most of them.

Constraints that still hold:
- The REST, STOMP and cursor contracts stay the same for the client. The cursor is opaque, so its contents may change.
- Redis stays for presence, rate limits and ws-tokens (ADR-0002).
- One backend instance and one inbound STOMP worker (ADR-0008) stay for now.
- Target hosting is a VPS plus managed services (Neon-style PostgreSQL, Upstash Redis).
- The backend is Spring Boot 4.2.0 today (`backend/pom.xml`); CM-122 moves it to JDK 25 before Track A.

## Decision
We use **PostgreSQL 18** as the only primary store, accessed through **Spring Data JPA (Hibernate)**, with the
schema owned by **Flyway** SQL migrations. Hot paths use native SQL. The rules below are part of the decision.

### 1. Stack and configuration
- Dependencies (Boot 4 split starters; verify names and artifacts against the Boot 4.2 BOM before CM-124):
  - `spring-boot-starter-data-jpa`;
  - `spring-boot-starter-flyway` (Boot 4 moved Flyway auto-configuration into its own module; plain `flyway-core`
    alone no longer configures it) plus `flyway-database-postgresql`;
  - `org.postgresql:postgresql` (runtime);
  - tests: `spring-boot-starter-data-jpa-test` (Boot 4 home of `@DataJpaTest`) and the Testcontainers PostgreSQL module.
    No H2: every slice runs against `postgres:18`.
- `spring.jpa.hibernate.ddl-auto=validate`. Flyway owns every DDL statement; Hibernate only checks the mapping.
- `spring.jpa.open-in-view=false`. No lazy loading outside a service transaction; services return DTOs.
- Flyway files live in `backend/src/main/resources/db/migration`, starting at `V1__baseline.sql`
  (the draft is in `docs/design/data-model.md`). A merged migration is never edited; fixes are new versions.

### 2. Query style
- Spring Data derived queries and JPQL for simple reads and writes.
- **Native SQL** (`@Query(nativeQuery = true)`) on hot or PostgreSQL-specific paths: keyset history, the aggregated
  unread count for the room list, guarded seat `UPDATE ... RETURNING`, `INSERT ... ON CONFLICT`, `GREATEST` read
  markers, reaction aggregation, trigram search.
- Every native query on a hot path gets an `EXPLAIN` check in the performance ticket (plan: "performance check").

### 3. Identifiers: UUIDv7 assigned by the application
- Every table with a surrogate key uses a `uuid` primary key holding a **UUIDv7** (time-ordered, so B-tree inserts
  stay near the right edge and ids sort roughly by creation time).
- The application assigns the id **when the entity object is built**, not at flush. That makes the id usable before
  the insert (events, idempotency, logs) and keeps it out of Hibernate's generator.
- Because the id is non-null before the first save, `SimpleJpaRepository.save` would treat the entity as existing and
  call `merge`, which runs a SELECT first. Entities with assigned ids therefore implement `Persistable<UUID>`:
  - `isNew()` returns a `@Transient boolean isNew = true`;
  - `@PostPersist` and `@PostLoad` set it to `false`.
- Join tables with natural keys (`room_members`, `user_blocks`, `message_reactions`) use composite keys if the data model's OPEN-10 is accepted; the
  same `Persistable` rule applies if they are saved through `save`.
- **OPEN: source of the UUIDv7 values.**
  - Question: what produces the v7 value at construction time?
  - Options: (a) a small in-house factory (RFC 9562 layout: 48-bit Unix milliseconds, version and variant bits,
    random bits from `SecureRandom`), about 20 lines with a unit test; (b) a library such as
    `com.fasterxml.uuid:java-uuid-generator`; (c) Hibernate 7 `@UuidGenerator(style = VERSION_7)`; (d) PostgreSQL 18
    `uuidv7()` as a column default.
  - (c) and (d) assign the id at insert, not at construction. They void the rule above and make `Persistable`
    unnecessary, so they are a different decision, not an implementation detail.
  - Recommendation: (a). It keeps the id before insert and adds no dependency (AGENTS.md section 7). Its unit test
    checks the version and variant bits and that ids from one millisecond later sort after earlier ones.
- The API keeps ids as **opaque strings** (see the data model). Clients must not parse, compare by format or assume
  24-hex ObjectIds.

### 4. Time
- All instants are `timestamptz`; Java uses `Instant` (AGENTS.md section 4).
- PostgreSQL stores microseconds. The application truncates every `Instant` it writes to
  `ChronoUnit.MICROS`, so the value in memory, the value in the row and the value in a cursor are identical.
  Without it, a nanosecond `Instant` compared with the stored microsecond value can skip or repeat a row on a
  page boundary.
- The message cursor (`service/MessageCursor`) encodes the microsecond timestamp plus the id (or a per-room
  sequence if the data model adopts one; see its OPEN item). The cursor stays opaque, so this is not a contract change.
- **Verify**: `Instant` maps to `timestamptz` under `ddl-auto=validate` with the Hibernate version in Boot 4.2
  (`hibernate.type.preferred_instant_jdbc_type` / `TIMESTAMP_UTC` defaults).

### 5. Transactions replace the ADR-0005 compensations
- Use-case methods in `service/` are `@Transactional`; read paths use `@Transactional(readOnly = true)`.
- Join inserts the member first (`ON CONFLICT DO NOTHING`), then takes the seat with one guarded statement in the
  same transaction:
  `UPDATE rooms SET member_count = member_count + 1 WHERE id = ? AND is_active AND (max_participants <= 0 OR member_count < max_participants)`.
  If either statement changes no row, the service throws and the transaction rolls back before `COMMIT`; there is
  no release step. The CHECK constraint on `rooms` is the backstop. Insert first lets the unique key tell
  `ALREADY_PARTICIPANT` from `ROOM_FULL` (`data-model.md` §3.1).
- Each compensation listed in "Context" becomes one transaction. The DM request-message claim, owner transfer and
  invitation accept no longer revert by hand.
- `RoomMembershipIT` (20 threads into capacity 10 gives exactly 10), `RoomOwnershipIT` and the concurrent
  clientMessageId test stay as the proof.
- Isolation stays at the PostgreSQL default, READ COMMITTED. Races are closed by guarded updates, row locks
  (`SELECT ... FOR UPDATE` on the **room row** where a read decides a write, for example owner transfer: locking
  member rows would not block a concurrent join's insert, while the join's FK check takes `FOR KEY SHARE` on the room
  row, which waits for `FOR UPDATE`) and unique constraints, not by SERIALIZABLE retries.
- **A lost connection must not hold locks.** A transaction whose client vanished keeps its row locks until
  PostgreSQL notices, which on a silent network drop can take minutes, and every join or send in that room waits.
  Starting values, to confirm on Neon and set per role (`ALTER ROLE ... SET`), since a transaction-mode pooler
  does not keep session settings:
  - `idle_in_transaction_session_timeout = 30s`: the server ends a transaction that sends nothing;
  - `lock_timeout = 5s`: a waiting request fails fast instead of hanging;
  - `statement_timeout = 15s`: a runaway query stops;
  - client side: pgjdbc `tcpKeepAlive=true`, and Hikari `keepaliveTime` and `maxLifetime` below the pooler's and
    Neon's idle limits, so a suspended compute does not leave dead connections in the pool.
  A lock or statement timeout surfaces as a `RuntimeException`, rolls back, and maps to a retryable error.

### 6. Side effects run after commit
- STOMP broadcasts, user-queue events and Redis writes that announce a database change are published as Spring
  application events and handled by `@TransactionalEventListener(phase = AFTER_COMMIT)`. A rolled-back change sends
  nothing, and a client never receives an id it cannot read yet.
- **The `fallbackExecution` trap.** With the default `fallbackExecution = false`, an event published when no
  transaction is active is **dropped silently**. The usual causes are a missing `@Transactional` or a self-call that
  bypasses the proxy. Rules:
  - keep `fallbackExecution = false`; setting it to `true` hides the bug and runs the side effect without a commit;
  - every publisher is a `@Transactional` service method called through the proxy;
  - a test for each event asserts that the listener ran after a real commit.
- An AFTER_COMMIT listener that writes to the database must use `@Transactional(propagation = REQUIRES_NEW)`;
  otherwise its write joins a transaction that has already committed and is never flushed.
- Listeners stay **synchronous** (no `@Async`), so the ordering guarantee of ADR-0008 holds. A listener failure is
  logged and does not undo the committed change.
- **A commit with an unknown result.** If the connection drops after `COMMIT` is sent and before its reply, the
  change may be committed while the service sees an error: the caller gets a 5xx and the AFTER_COMMIT listeners do
  not run, so the event is lost. No database removes this case. It is handled by design:
  - every write is safe to retry: join retries answer 409 `ALREADY_PARTICIPANT` (the `(room_id, user_id)` key), a
    resent message is deduplicated by `clientMessageId` (AC-008-13), other inserts use `ON CONFLICT` (§7);
  - a client that misses an event recovers by refetching state on reconnect or on the next room-list load;
  - the same recovery covers a crash between commit and publish.
  If an event must never be lost, the next step is a transactional outbox: the event row is written in the same
  transaction and a worker publishes it. It is not adopted now; it would need its own ADR.

### 7. Idempotent inserts use `INSERT ... ON CONFLICT`
- PostgreSQL marks the whole transaction as aborted after any error, including a unique violation. Catching
  `DataIntegrityViolationException` / `DuplicateKeyException` inside a transaction and continuing fails every
  later statement with "current transaction is aborted". **Never catch a duplicate-key error inside a transaction
  to mean "already exists".**
- Insert-if-absent is a native `INSERT ... ON CONFLICT DO NOTHING` (or `DO UPDATE`) with `RETURNING`:
  - `DO NOTHING ... RETURNING` returns **no row** on conflict, so the caller then SELECTs the existing row in the
    same transaction;
  - with a partial unique index the conflict target must repeat the predicate, for example
    `ON CONFLICT (room_id, sender_id, client_message_id) WHERE client_message_id IS NOT NULL DO NOTHING`.
- Applies to: message `clientMessageId`, the OAuth user upsert (refreshes name, avatar and email), blocks, reports,
  reactions, and the DM pair (`member_key`).
- A unique violation that still escapes (a constraint no use case expects) is a bug: it rolls back and maps to 409
  `DUPLICATE_RESOURCE` at the edge, never retried inside the same transaction.

### 8. JPA entity rules
- No Lombok `@Data`, `@EqualsAndHashCode` or `@ToString` on entities: they touch lazy associations and break
  equality across persistence states. Use `@Getter`, explicit setters only where a use case needs them, and a
  protected no-arg constructor.
- `equals`/`hashCode` use the id only (safe because ids are assigned at construction); `hashCode` is constant
  per class.
- An entity references **another aggregate by id** (`UUID roomId`), not by `@ManyToOne`. Associations are allowed
  only inside one aggregate, and are `LAZY`. This keeps loads predictable and avoids N+1 behind the API.
- Enums are `@Enumerated(EnumType.STRING)` mapped to `text` columns with a CHECK (see the data model; verify that
  `validate` accepts `text` for a STRING enum).
- Bulk updates and deletes are `@Modifying(clearAutomatically = true, flushAutomatically = true)` so that the
  persistence context never returns a stale entity after the statement.
- Entities never leave the service layer (AGENTS.md section 3); controllers get records.
- Entities stay in `model/` for now; moving them to `domain/` is a separate follow-up.

## Alternatives considered
| Option | Pros | Cons |
|---|---|---|
| Stay on MongoDB, add `MongoTransactionManager` + `@Transactional` | No migration; Atlas already runs a replica set; removes most compensations | Local compose and Testcontainers must run a replica set; write-conflict retries; no foreign keys or CHECK constraints, so integrity stays in code; relational reads (unread counts, membership joins) stay aggregations; does not match the product direction the owner chose |
| PostgreSQL + Spring Data JDBC | Simple aggregate model, no lazy loading or persistence context surprises, explicit SQL | Smaller ecosystem; no dirty checking, so every update is hand-written; weaker support for the mixed derived/native query style; team and owner prefer JPA (decision 2026-11-05) |
| PostgreSQL + jOOQ | Type-safe SQL, ideal for the native hot paths, no ORM | Code generation step in the build; more code for simple CRUD; one more dependency; can be added later for hot paths if JPA native queries become hard to maintain |
| PostgreSQL + JPA (chosen) | Transactions, FKs and constraints solve ADR-0005's problems directly; mainstream Spring stack; native SQL where needed | ORM pitfalls (merge on assigned ids, lazy loading, stale context after bulk updates) need the rules above; Flyway migrations must be reviewed like code |

## Consequences
- Positive:
  - Join, accept, owner leave and the DM request slot become one transaction each; the "counter one too high
    after a crash" drift of ADR-0005 disappears.
  - Foreign keys, CHECK constraints and partial unique indexes enforce invariants that today live only in code.
  - The room list unread count becomes one aggregated query instead of one query per room.
  - The cursor moves to microsecond precision, removing the millisecond tie risk.
- Negative / technical debt:
  - Fresh production start: users sign in again and old messages are not migrated (owner decision 2026-11-05).
  - Every message send now runs inside a transaction; the single inbound worker (ADR-0008) makes a slow query
    delay every session, so Hikari sizing and `EXPLAIN` checks are required before cutover.
  - Hibernate adds a persistence context to reason about; the entity rules above must be enforced in review.
  - The unused Mongo-era fields listed in the data model mapping are dropped.
- Follow-up tasks:
  - On acceptance: mark ADR-0001 and ADR-0005 `Superseded by ADR-0009` (not done in this draft).
  - Owner picks the UUIDv7 source (OPEN in §3) and the data model's OPEN-1..10.
  - Verify the Boot 4.2 starter names and the `validate` type checks (foundation ticket).
  - Confirm the §5 timeout values and the Hikari keepalive settings against Neon's pooler (foundation ticket).
  - Frontend: treat 409 `ALREADY_PARTICIPANT` on a join retry as joined (separate ticket; behaviour already in `chat-rooms`).
  - Write the `migrate-to-postgres` OpenSpec change with the MODIFIED deltas listed at the end of
    `docs/design/data-model.md`.
  - Update `AGENTS.md` (stack, commands), `docs/README.md` and `docs/design/websocket-protocol.md` (instance and
    consistency notes that cite MongoDB) in the migration change.
