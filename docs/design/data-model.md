# Data model: relational (PostgreSQL)

Status: **Proposed** (CM-123, Phase 0). Decision record: ADR-0009 (Proposed). Plan: `docs/plan/MIGRATION-PLAN.md`.

This document describes the **target** PostgreSQL model. The code still runs on MongoDB until the migration
tickets land. The running Mongo model is described by this file as of develop `1b45dc5`
(`git show 1b45dc5:docs/design/data-model.md`).

Every choice the owner has not made yet is marked **OPEN-n** in the form "question - options - recommendation".
The V1 DDL below follows each recommendation so that it is concrete; lines that depend on an OPEN item carry an
`-- OPEN-n` comment, and the alternative is shown next to the item. If the owner picks another option, the DDL
changes with it.

## 1. Conventions
- **Ids:** `uuid` primary keys holding UUIDv7, assigned by the application when the entity is built (ADR-0009 §3).
  No database default. Join tables use composite natural keys (OPEN-10).
- **Time:** `timestamptz`, written as `Instant` truncated to microseconds (ADR-0009 §4).
- **Enums:** `text` plus a CHECK listing the allowed values (OPEN-4). Java maps them with `@Enumerated(STRING)`.
- **Names:** tables plural snake_case; constraints `<table>_<what>_{pk,fk,uk,ck}`, indexes `<table>_<what>_idx`.
- **Cross-aggregate references** are plain FK columns, mapped in Java as ids, not associations (ADR-0009 §8).
- **Deletes:** rooms are soft-deleted (`is_active = false`). No user or message hard-delete API exists. FKs from
  child rows of a room use `ON DELETE CASCADE` so a future hard delete stays consistent.
- **Schema owner:** Flyway, `backend/src/main/resources/db/migration/V1__baseline.sql`; Hibernate runs
  `ddl-auto=validate`.

## 2. Tables

### 2.1 `users`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `provider` | text | no | OAuth provider registration id |
| `provider_id` | text | no | subject at the provider |
| `email` | text | yes | from the provider; never returned by search (AC-006-1), never logged |
| `name` | text | yes | display name; readers show `Unknown User` when null |
| `avatar_url` | text | yes | |
| `created_at` | timestamptz | no | set on first insert only |
| `updated_at` | timestamptz | no | set on every upsert |

- `users_provider_uk` UNIQUE (`provider`, `provider_id`): the OAuth upsert target
  (`INSERT ... ON CONFLICT (provider, provider_id) DO UPDATE SET name, avatar_url, email, updated_at`). This also
  fixes the null `createdAt` the Mongo upsert left on some rows.
- `users_email_idx` (`email`): `UserRepository.findByEmail` exists today.
- `users_name_trgm_idx` GIN trigram on the search expression (OPEN-5).

### 2.2 `rooms`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `type` | text | no | `PUBLIC` \| `PRIVATE` \| `DIRECT_MESSAGE` |
| `state` | text | no | `ACTIVE` (default) \| `REQUESTED`; `REQUESTED` only for DMs (ADR-0006) |
| `name` | text | yes | |
| `description` | text | yes | at most 500 characters (request DTO limit) |
| `created_by` | uuid | no | FK `users`; history only, the owner is the `OWNER` member row (CM-076) |
| `max_participants` | integer | no | `<= 0` means unlimited; DMs are fixed at 2 |
| `member_count` | integer | no | number of `room_members` rows; changed only by guarded updates |
| `member_key` | text | yes | DMs in `REQUESTED` or `ACTIVE`: the two user ids sorted and joined with `:`; cleared by soft delete, decline and expiry |
| `allow_file_sharing` | boolean | no | was `settings.allowFileSharing` |
| `allow_guest_users` | boolean | no | was `settings.allowGuestUsers` |
| `moderation_required` | boolean | no | was `settings.moderationRequired` |
| `welcome_message` | text | yes | at most 500 characters (`RoomSettingsRequest.WELCOME_MESSAGE_MAX_LENGTH`) |
| `is_active` | boolean | no | soft-delete flag |
| `deleted_at` | timestamptz | yes | set exactly when `is_active = false` |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | membership and settings changes; replaces the Mongo `lastActivity` (`LocalDateTime`) and feeds the response field `ChatRoomResponse.updatedAt` (OPEN-7) |
| `last_activity_at` | timestamptz | no | last non-SYSTEM message time; starts at `created_at`, so the Mongo "missing means createdAt" fallback is gone |
| `last_message_id` | uuid | yes | last non-SYSTEM message (OPEN-1) |
| `last_message_seq` | bigint | no | per-room sequence allocator, default 0 (OPEN-2) |

Constraints:
- `rooms_member_count_ck`: `member_count >= 0 AND (max_participants <= 0 OR member_count <= max_participants)`.
  Backstop only: seat reservation and capacity edits are guarded `UPDATE`s, so the CHECK never fires in normal use
  (a CHECK violation would abort the transaction, ADR-0009 §7).
- `rooms_dm_capacity_ck`: `type <> 'DIRECT_MESSAGE' OR max_participants = 2`.
- `rooms_state_ck`: `state = 'ACTIVE' OR type = 'DIRECT_MESSAGE'`.
- `rooms_member_key_ck`: `member_key IS NULL OR type = 'DIRECT_MESSAGE'`.
- `rooms_deleted_ck`: `is_active = (deleted_at IS NULL)`.
- `rooms_last_message_fk`: (`last_message_id`, `id`) -> `messages` (`id`, `room_id`) `ON DELETE SET NULL (last_message_id)`,
  added by `ALTER TABLE` after `messages` exists (OPEN-1). The composite key also guarantees the message belongs
  to this room.

Indexes:
- `rooms_member_key_uk` UNIQUE (`member_key`) WHERE `member_key IS NOT NULL`: one live DM per pair (AC-003-2).
- `rooms_name_trgm_idx` GIN trigram on the search expression of `name` WHERE `is_active` (discover; OPEN-5).

### 2.3 `room_members` (was `participants`)
| Column | Type | Null | Notes |
|---|---|---|---|
| `room_id` | uuid | no | PK part; FK `rooms` ON DELETE CASCADE |
| `user_id` | uuid | no | PK part; FK `users` |
| `role` | text | no | `OWNER` \| `ADMIN` \| `MEMBER` |
| `joined_at` | timestamptz | no | |
| `last_read_at` | timestamptz | no | read marker; a new member gets `now` |
| `hidden_at` | timestamptz | yes | DM hidden by this member (AC-009-21) |

- PK (`room_id`, `user_id`) (OPEN-10): a user is a member at most once per room. Join inserts use
  `ON CONFLICT DO NOTHING`; zero rows means `ALREADY_PARTICIPANT` (409).
- `room_members_user_idx` (`user_id`, `room_id`): "my rooms" and the per-frame membership check.
- `room_members_one_owner_uk` UNIQUE (`room_id`) WHERE `role = 'OWNER'` (OPEN-8).

### 2.4 `messages`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `room_id` | uuid | no | FK `rooms` |
| `seq` | bigint | no | per-room order, from `rooms.last_message_seq` (OPEN-2) |
| `sender_id` | uuid | yes | FK `users`; NULL exactly for `SYSTEM` (replaces the `"SYSTEM"` literal) |
| `client_message_id` | text | yes | client `tempId` (AC-008-13) |
| `type` | text | no | `TEXT` \| `IMAGE` \| `VIDEO` \| `VOICE` \| `FILE` \| `SYSTEM`; clients may send only `TEXT` (CM-056) |
| `content` | text | no | at most 5000 characters (AC-004-3) |
| `created_at` | timestamptz | no | |
| `updated_at` | timestamptz | no | |
| `is_updated` | boolean | no | returned as `isUpdated` |
| `is_deleted` | boolean | no | soft delete; excluded from history, unread and reactions |
| `reply_to_message_id` | uuid | yes | reply snapshot (SPEC-014, AC-014-3) |
| `reply_to_sender_id` | uuid | yes | snapshot, no FK |
| `reply_to_sender_name` | text | yes | snapshot |
| `reply_to_preview` | text | yes | target text truncated to 120 code points; empty for non-text targets |
| `reply_to_type` | text | yes | target `type` |

Constraints:
- `messages_system_sender_ck`: `(type = 'SYSTEM') = (sender_id IS NULL)`.
- `messages_id_room_uk` UNIQUE (`id`, `room_id`): target of the composite FKs from `rooms`, replies and reactions.
- `messages_room_seq_uk` UNIQUE (`room_id`, `seq`) (OPEN-2). Also the history and context index.
- `messages_reply_fk`: (`reply_to_message_id`, `room_id`) -> `messages` (`id`, `room_id`): a reply targets a
  message of the same room. `MATCH SIMPLE`, so non-replies are not checked.
- `messages_reply_snapshot_ck`: no snapshot columns without `reply_to_message_id`.

Indexes:
- `messages_client_id_uk` UNIQUE (`room_id`, `sender_id`, `client_message_id`) WHERE `client_message_id IS NOT NULL`.
  The send path is `INSERT ... ON CONFLICT (room_id, sender_id, client_message_id) WHERE client_message_id IS NOT NULL DO NOTHING RETURNING ...`,
  then a SELECT of the stored row when nothing came back (ADR-0009 §7).
- `messages_unread_idx` (`room_id`, `created_at`) WHERE `type <> 'SYSTEM' AND NOT is_deleted`: unread counts.

Dropped: `attachments` (unused; plan decision).

### 2.5 `message_reactions` (was `reactions`)
| Column | Type | Null | Notes |
|---|---|---|---|
| `message_id` | uuid | no | PK part |
| `room_id` | uuid | no | kept for AC-015-2 and the room cleanup (OPEN-3) |
| `user_id` | uuid | no | PK part; FK `users` |
| `emoji` | text | no | |
| `created_at` | timestamptz | no | when this emoji was chosen; a change of emoji sets it again |

- PK (`message_id`, `user_id`): one reaction per user per message (AC-015-2). The Mongo `_id` is dropped.
- `message_reactions_message_fk`: (`message_id`, `room_id`) -> `messages` (`id`, `room_id`) ON DELETE CASCADE, so
  `room_id` can never disagree with the message (OPEN-3).
- `message_reactions_message_created_idx` (`message_id`, `created_at` DESC, `user_id` DESC): who-reacted pages
  (AC-015-6). Their opaque cursor encodes (`created_at`, `user_id`).
- `message_reactions_room_idx` (`room_id`): cleanup when a room is soft-deleted (AC-015-11).
- Set: `INSERT ... ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = EXCLUDED.created_at WHERE message_reactions.emoji <> EXCLUDED.emoji`.
  Repeating the same emoji keeps `created_at`. The Mongo "one retry as an update" disappears.

### 2.6 `membership_requests`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `kind` | text | no | `INVITE` \| `DM_REQUEST` (`JOIN_REQUEST` reserved for v1, not in the CHECK) |
| `room_id` | uuid | no | FK `rooms` ON DELETE CASCADE |
| `inviter_id` | uuid | no | FK `users`; inviter or DM sender |
| `target_user_id` | uuid | no | FK `users`; invitee or DM recipient |
| `status` | text | no | `PENDING` \| `ACCEPTED` \| `DECLINED` \| `REVOKED` \| `EXPIRED` (`REJECTED` reserved for v1) |
| `pair_key` | text | yes | `DM_REQUEST` only; same format as `member_key` |
| `created_at` | timestamptz | no | |
| `expires_at` | timestamptz | no | |
| `decided_at` | timestamptz | yes | |
| `cooldown_until` | timestamptz | yes | declined `DM_REQUEST` only (decided + 30 days) |

Constraints: `(kind = 'DM_REQUEST') = (pair_key IS NOT NULL)`; `cooldown_until IS NULL OR (kind = 'DM_REQUEST' AND status = 'DECLINED')`;
`inviter_id <> target_user_id`.

Indexes:
- `membership_requests_room_target_pending_uk` UNIQUE (`room_id`, `target_user_id`) WHERE `status = 'PENDING'`.
- `membership_requests_target_kind_status_idx` (`target_user_id`, `kind`, `status`).
- `membership_requests_room_status_idx` (`room_id`, `status`).
- `membership_requests_pair_cooldown_idx` (`pair_key`, `cooldown_until`) WHERE `pair_key IS NOT NULL`.
- `membership_requests_pending_expiry_idx` (`expires_at`) WHERE `status = 'PENDING'`: the hourly expiry job
  (closes the CM-072 follow-up).

### 2.7 `user_blocks`
| Column | Type | Null | Notes |
|---|---|---|---|
| `blocker_id` | uuid | no | PK part; FK `users` |
| `blocked_id` | uuid | no | PK part; FK `users` |
| `created_at` | timestamptz | no | |

- PK (`blocker_id`, `blocked_id`); CHECK `blocker_id <> blocked_id`. Block is `ON CONFLICT DO NOTHING`
  (already blocked is success). The Mongo `_id` is dropped.
- `user_blocks_blocked_blocker_idx` (`blocked_id`, `blocker_id`): reverse check. "Blocked either way" is one query
  with `OR` over both keys.

### 2.8 `reports`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `reporter_id` | uuid | no | FK `users` |
| `target_type` | text | no | `USER` \| `MESSAGE` \| `ROOM` |
| `target_id` | uuid | no | polymorphic, so no FK |
| `reason` | text | no | `SPAM` \| `HARASSMENT` \| `INAPPROPRIATE` \| `OTHER` |
| `note` | text | yes | at most 500 characters; never logged |
| `created_at` | timestamptz | no | |

- `reports_reporter_target_uk` UNIQUE (`reporter_id`, `target_type`, `target_id`); insert is `ON CONFLICT DO NOTHING`.
- `reports_target_idx` (`target_type`, `target_id`) for later reviews. No status column in v0.

## 3. Behaviour that the schema supports
These rules are unchanged from the Mongo model unless stated; only the mechanism changes.

### 3.1 Membership and capacity (replaces the ADR-0005 flows)
```
join:   BEGIN
        INSERT INTO room_members (room_id, user_id, role, joined_at, last_read_at)
          VALUES (:room, :user, 'MEMBER', :now, :now)
          ON CONFLICT (room_id, user_id) DO NOTHING              -- 0 rows: ROLLBACK, 409 ALREADY_PARTICIPANT
        UPDATE rooms SET member_count = member_count + 1, updated_at = :now
          WHERE id = :room AND is_active AND (max_participants <= 0 OR member_count < max_participants)
                                                                 -- 0 rows: ROLLBACK, 404 if the room is missing
                                                                 -- or inactive, else 409 ROOM_FULL
        COMMIT, then publish events (AFTER_COMMIT)
leave:  BEGIN; DELETE FROM room_members ... (0 rows: not a member); UPDATE rooms SET member_count = member_count - 1; COMMIT
edit:   UPDATE rooms SET ..., max_participants = :new WHERE id = ? AND (:new <= 0 OR member_count <= :new)
```
- "ROLLBACK" means inside the transaction, before `COMMIT`: the service throws an unchecked exception from its
  `@Transactional` method and Spring rolls back. Nothing a failed join wrote is ever committed.
- Insert first, then take the seat. The unique key decides duplicates: a second join by the same user waits on the
  first one's uncommitted row, then sees the conflict and answers `ALREADY_PARTICIPANT`, never `ROOM_FULL`. A member
  who joins a full room again also gets `ALREADY_PARTICIPANT`. Seat first would answer `ROOM_FULL` in both cases.
- A seat update that matches no row rolls the member insert back, so no row exists without a seat. To pick 404 or
  409, the service reads `is_active` of the room before it throws (the transaction is still usable: no error
  happened).
- Any SQL error (the `rooms_member_count_ck` backstop, an FK violation) aborts the transaction, and a crash or a lost
  connection before `COMMIT` rolls it back on the server. No compensation step, no counter drift.
- Lock order: the insert's FK check takes `FOR KEY SHARE` on the room row and the seat update takes
  `FOR NO KEY UPDATE`; these do not conflict, so a join never blocks itself. `FOR KEY SHARE` does conflict with
  `FOR UPDATE`, so a join waits for an owner leave that holds the room row (below).
- Invitation accept and DM accept: in one transaction, the guarded `PENDING -> ACCEPTED` update, the seat
  reservation and the member insert; any failure rolls back, so the request stays `PENDING` (AC-009-2 scenario
  "Seat reservation fails" keeps its observable result).
- Owner leave (AC-009-24): in one transaction, lock the **room row** first (`SELECT ... FROM rooms WHERE id = ? FOR UPDATE`),
  then read the members. Locking member rows would not block a concurrent join's insert; the room row does, because
  the join's insert (its FK check) and the message `seq` allocation take the same row, so every membership change in a room
  runs one at a time. Then pick the earliest `joined_at` ADMIN, else the earliest MEMBER (tie-break `user_id`), delete the leaving owner's row first,
  then promote (this order keeps `room_members_one_owner_uk` satisfied), and release the seat. A sole member
  deletes the room. The 5-retry loop and the revert step go away.

### 3.2 Soft delete
`DELETE /api/v1/rooms/{roomId}` (creator only), in one transaction: snapshot member ids for the terminal event,
set `is_active = false`, `deleted_at = now`, `member_count = 0`, `member_key = NULL`, delete the room's
`room_members` and `message_reactions` rows. After commit, broadcast the SYSTEM message and `ROOM_REMOVED`.
Messages of deleted rooms are kept. Inactive rooms are invisible to every read and cannot be joined.
`isUserParticipant` still requires an active room and a member row.

### 3.3 Message send, activity and the last message
In one transaction:
1. allocate `seq`: `UPDATE rooms SET last_message_seq = last_message_seq + 1 WHERE id = ? RETURNING last_message_seq`
   (OPEN-2; this row lock serializes sends within one room until commit);
2. with the room row locked, look up the client id; if a row exists, roll back (no `seq` is used) and return the
   stored row. The insert keeps `ON CONFLICT` on the client id as a backstop. Any other rollback can still leave a
   gap in `seq`; gaps are allowed, because the cursor needs order, not contiguous numbers;
3. for non-SYSTEM messages, set `last_activity_at` and `last_message_id` on the room (OPEN-1); SYSTEM messages never
   touch them (AC-008-7);
4. clear `hidden_at` on member rows hidden before this message (AC-009-21).

Because the room row is locked from step 1 to commit, the last message can never move backwards; the Mongo
"`lastActivityAt < message.createdAt`" guard is not needed.

DM request message (AC-009-10): the sender's single message in a `REQUESTED` room is claimed by
`UPDATE rooms SET last_message_id = ? ... WHERE id = ? AND state = 'REQUESTED' AND last_message_id IS NULL`
in the same transaction. Zero rows means the slot is taken (refuse). A failed send rolls the claim back, so
`releaseRequestMessage` disappears. This claim depends on keeping `last_message_id` (OPEN-1).

### 3.4 History, context and cursor
- History: `WHERE room_id = ? AND NOT is_deleted AND seq < :cursorSeq ORDER BY seq DESC LIMIT :limit + 1`, then
  reversed to oldest first. Limits: non-positive means 50, capped at 100. `nextCursor` is the oldest returned row;
  `hasMore = nextCursor != null`. Contract unchanged (AC-004-6).
- Context window: target plus up to `limit` (default 20, max 50) rows each side, `seq < t.seq` descending and
  `seq > t.seq` ascending.
- Cursor (`MessageCursor`): opaque unpadded base64url. Content becomes `<seq>` (OPEN-2) or
  `<created_at epoch micros>:<id>` (OPEN-2 option a). Malformed values still return 400 `VALIDATION_FAILED`.
- Reply previews are redacted to `null` while the target `is_deleted`; one extra query by id per page with replies.
- Reactions per page: one aggregated query grouped by (`message_id`, `emoji`) with count, first `created_at` and
  whether the caller chose it; the service keeps the top 6 per message.

### 3.5 Unread counts and the room list
- Read marker: `UPDATE room_members SET last_read_at = GREATEST(last_read_at, :now)` (replaces `$max`).
- Unread = messages in the room with `created_at > last_read_at`, `sender_id <> caller`, not SYSTEM, not deleted.
- The room list runs **one** aggregated query for all rooms instead of one per room:
  ```sql
  SELECT rm.room_id, count(m.id) AS unread
  FROM room_members rm
  LEFT JOIN messages m ON m.room_id = rm.room_id AND m.created_at > rm.last_read_at
       AND m.type <> 'SYSTEM' AND NOT m.is_deleted AND m.sender_id <> rm.user_id
  WHERE rm.user_id = :caller AND rm.room_id = ANY(:roomIds)
  GROUP BY rm.room_id;
  ```
  It uses `messages_unread_idx`. The last message preview (at most 100 characters) and sender name come from a join
  on `last_message_id` (OPEN-1).

### 3.6 Search
- User search and discover use a substring match on the normalized name with an explicit `ORDER BY`
  (name, then id) and an empty-safe exclusion list (no `NOT IN ()` with an empty list).
- AC-006-4 (literal matching): `%`, `_` and `\` in the query are escaped and the query uses `LIKE ... ESCAPE '\'`.
  This replaces the regex quoting of the Mongo derived query.
- Matching is case-insensitive (AC-006-2); whether it is also accent-insensitive is OPEN-5.

### 3.7 Requests, blocks, reports and expiry
- Invitation and DM request lifecycles are unchanged (SPEC-009, ADR-0006). An expired `PENDING` row found by a new
  invite for the same person is set to `EXPIRED` first, in the same transaction as the new insert.
- Hourly expiry job: pages of 100 `PENDING` rows with `expires_at <= now` (index `membership_requests_pending_expiry_idx`),
  each moved with a guarded update; a `DM_REQUEST` also soft-deletes its room in the same transaction, and
  `ROOM_REMOVED {reason: EXPIRED}` goes out after commit. Reads and accepts still check `expires_at`.
- DM cooldown check: `exists(pair_key = ? AND cooldown_until > now)`, both directions by the sorted key.

### 3.8 Room type policies (CM-041)
Unchanged; listed here because services rely on it.

| Type / policy | Create | Join | Add participant | Update | Leave |
|---|---|---|---|---|---|
| PUBLIC | Group, one OWNER, default unlimited capacity | Allowed | CM-008 role rules | OWNER or ADMIN; guarded capacity edit | Anyone; OWNER leaving transfers ownership, a sole member deletes the room (AC-009-24) |
| PRIVATE | Group, one OWNER, default unlimited capacity | Denied (403) | CM-008 role rules | OWNER or ADMIN; guarded capacity edit | Same as PUBLIC |
| DIRECT_MESSAGE | Existing other user, OWNER + MEMBER, capacity 2; self DM denied (400) | Denied (403) | Denied (403 FORBIDDEN_ACTION) | Capacity changes denied (400) | Denied (403) |

## 4. OPEN items
**OPEN-1: last message on `rooms`.**
- Question: how does the room list get each room's last message, given that `rooms.last_message_id` -> `messages`
  and `messages.room_id` -> `rooms` form a circular FK?
- Options:
  - (a) `rooms.last_message_id` with a composite FK added by `ALTER TABLE` after `messages` exists,
    `ON DELETE SET NULL (last_message_id)` (PostgreSQL 15+), updated in the send transaction;
  - (b) no column; the room list uses `LEFT JOIN LATERAL (SELECT ... FROM messages WHERE room_id = r.id AND type <> 'SYSTEM' AND NOT is_deleted ORDER BY seq DESC LIMIT 1)`;
    the AC-009-10 claim then needs another mechanism (for example a `request_message_sent boolean` on `rooms`, or a
    unique partial index on `messages (room_id) WHERE` the room is `REQUESTED`, which a plain index cannot express);
  - (c) denormalized copy columns (`last_message_preview`, `last_message_sender_id`, `last_message_at`) with no FK,
    as the Mongo embedded summary did.
- Recommendation: (a). It keeps the AC-009-10 claim as one guarded update, makes the room list a simple join, and
  the circular FK is harmless because a room always exists before its first message. (b) is the fallback if the
  extra write per send shows up in the performance check.

**OPEN-2: per-room `seq` for ordering and the cursor.**
- Question: should messages carry a per-room sequence number, used for history order and the cursor?
- Options:
  - (a) no `seq`; keyset on (`created_at`, `id`) with microsecond time; index
    `messages_room_created_id_idx (room_id, created_at DESC, id DESC)`;
  - (b) `seq bigint` allocated from `rooms.last_message_seq` in the send transaction (DDL default);
  - (c) one global `bigint` identity column, ordered per room by index.
- Recommendation: (b). Order then equals commit order within a room (app `Instant.now()` can disagree with commit
  order under concurrency), the cursor shrinks to one number, and a future `after=` catch-up (v1, D-11) becomes
  `seq > n`. Cost: every send in a room, including SYSTEM messages, locks the room row until commit. Sends already
  update that row for the last message (OPEN-1 (a)), and ADR-0008 already serializes inbound frames.

**OPEN-3: `message_reactions.room_id`.**
- Question: keep `room_id` on reactions?
- Options:
  - (a) keep it, with the composite FK (`message_id`, `room_id`) -> `messages (id, room_id)` so it cannot drift;
  - (b) drop it and clean up with `DELETE ... USING messages WHERE messages.room_id = ?`.
- Recommendation: (a). AC-015-2 lists `roomId` as a stored field and AC-015-11 deletes by room in one statement;
  the FK removes the only risk of the copy. (b) would need a MODIFIED delta on AC-015-2 for the field list as well.

**OPEN-4: enum storage.**
- Question: how are enums (`type`, `state`, `role`, `kind`, `status`, `target_type`, `reason`) stored?
- Options: (a) `text` + CHECK; (b) PostgreSQL `CREATE TYPE ... AS ENUM`; (c) lookup tables with FKs.
- Recommendation: (a). Adding a value is a one-line migration (`DROP`/`ADD CONSTRAINT`), Hibernate maps it with
  `@Enumerated(STRING)` without a custom type, and `ddl-auto=validate` accepts it (verify in the foundation ticket).
  (b) needs `ALTER TYPE ... ADD VALUE`, which cannot be removed, and a Hibernate type mapping.

**OPEN-5: trigram search and Vietnamese names.**
- Question: which normalization and index back user search and discover?
- Options:
  - (a) `pg_trgm` only: GIN index on `lower(name)`, query `lower(name) LIKE lower(:q)` (case-insensitive only;
    "Nguyen" does not find "Nguyễn");
  - (b) `pg_trgm` + `unaccent`: `unaccent` is not IMMUTABLE, so the index needs a wrapper
    `CREATE FUNCTION immutable_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;`
    and the index is on `lower(immutable_unaccent(name))`; checked on PostgreSQL 18.7: `Nguyễn Đức Đạt` becomes
    `Nguyen Duc Dat` with the default rules;
  - (c) a stored generated column `search_name` with the same expression, indexed (same wrapper requirement).
- Recommendation: (b). Most users type Vietnamese names without diacritics. This adds accent-insensitive matching,
  which AC-006-2 does not require today, so it needs an ADDED or MODIFIED delta on `user-search`. Verify that the
  managed PostgreSQL provider allows `CREATE EXTENSION pg_trgm` and `unaccent` (Neon does; check the chosen host).

**OPEN-6: ids in the API.**
- Question: what string do clients see for ids?
- Options: (a) canonical lowercase UUID text (`0193...-....`); (b) a shorter encoding (base62 or base64url of the
  16 bytes).
- Recommendation: (a). It needs no codec in the backend, logs and database queries match what clients see, and
  ids stay opaque strings in the contract either way. Clients must not assume 24-hex ObjectIds:
  `frontend/lib/utils/messageUtils.ts` replaces its ObjectId tie-break with a plain string compare. Lowercase UUIDv7
  strings compare in creation order to the millisecond, so that compare still works as a tie-break; ordering
  itself comes from the server (`seq` under OPEN-2 (b)).

**OPEN-7: `LocalDateTime` fields in responses.**
- Question: `ChatRoomResponse.createdAt` and `ChatRoomResponse.updatedAt` are `LocalDateTime` today and serialize
  without a zone (for example `2026-12-03T10:54:23.208`). With `timestamptz` and `Instant` they would serialize as
  ISO-8601 UTC with `Z`. (`Participant.joinedAt` is not in any response.)
- Options: (a) switch the two response fields to `Instant` (the wire format gains `Z`); (b) keep `LocalDateTime` in
  the DTO, converted from the stored `Instant` at UTC.
- Recommendation: (b) for the migration, because the plan requires REST and STOMP contracts to stay unchanged for
  the client. (a) follows AGENTS.md section 4 but is a contract change: it needs an explicit owner exception, a check
  of the frontend parsers, and its own change. No `openspec/specs` requirement names these fields' format.

**OPEN-8: one owner per room in the schema.**
- Question: enforce "exactly one OWNER row per room" with `room_members_one_owner_uk`?
- Options: (a) add the partial unique index (DDL default); (b) keep the rule in code only.
- Recommendation: (a). It turns the owner-transfer race into a constraint. The transfer must delete the old owner
  row before promoting (section 3.1), because a partial unique index cannot be deferred.

**OPEN-9: unused Mongo fields on members.**
- Question: drop `Participant.isMuted`, `isBlocked`, `nickName`, `lastSeenAt` and `updatedAt`? They are written
  with defaults and never read by the API or services.
- Options: (a) drop them all; (b) keep `is_muted boolean NOT NULL DEFAULT false` as the v1 mute placeholder and drop
  the rest.
- Recommendation: (a). Mute (AC-009-27) is v1 and can add its column with its own migration. The
  `membership-consent-safety` purpose text names `participants.isMuted`; update it in the same change (purpose text,
  not a requirement).

**OPEN-10: keys of the join tables.**
- Question: do `room_members`, `user_blocks` and `message_reactions` keep a surrogate `id`, or use composite keys?
- Options: (a) composite PKs (`room_id, user_id`), (`blocker_id, blocked_id`), (`message_id, user_id`) and drop the
  Mongo `_id` (DDL default); (b) a uuid `id` PK plus a UNIQUE constraint on the natural pair (the plan allowed
  "PK or unique").
- Recommendation: (a). No API exposes these ids: members are addressed by `userId`
  (`/rooms/{roomId}/members/{userId}`), blocks by `/users/{userId}/block`, reactions by message and caller. The
  natural key is the `ON CONFLICT` target, and there is no second index to maintain. (b) only helps if a future API
  needs to address one row by its own id.

## 5. Mapping from Mongo collections
| Mongo collection | Table | Field changes |
|---|---|---|
| `users` | `users` | `_id` ObjectId -> `id` uuid. Dropped: `roles` (always `USER`, unused) and `emailVerified` (always false) - plan decision. `createdAt` set on insert by the upsert. |
| `chat_rooms` | `rooms` | `settings.*` -> 4 columns. `lastActivity` (LocalDateTime) -> `updated_at` (OPEN-7). `lastMessage` (embedded) -> `last_message_id` (OPEN-1). `state` missing-means-ACTIVE -> `NOT NULL DEFAULT 'ACTIVE'`. `deletedAt` LocalDateTime -> timestamptz. `memberKey` sparse unique -> partial unique. Legacy `participants`/`admins` arrays: not carried. New: `last_message_seq` (OPEN-2). |
| `participants` | `room_members` | `_id` dropped (PK `room_id, user_id`). `chatRoomId` -> `room_id`. `joinedAt` LocalDateTime -> timestamptz. `lastReadAt` becomes NOT NULL (fresh start, so no "missing means 0 unread" rule). Dropped: `isMuted`, `isBlocked`, `nickName`, `lastSeenAt`, `updatedAt` (OPEN-9). |
| `messages` | `messages` | `chatRoomId` -> `room_id`. `senderId` `"SYSTEM"` literal -> NULL with CHECK. `replyTo` subdocument -> 5 `reply_to_*` columns. `attachments` dropped (plan decision). New: `seq` (OPEN-2). |
| `reactions` | `message_reactions` | `_id` (UUID string) dropped; PK `message_id, user_id`. `roomId` kept (OPEN-3). |
| `membership_requests` | `membership_requests` | Same fields; new index for the expiry job. |
| `user_blocks` | `user_blocks` | `_id` dropped; PK `blocker_id, blocked_id`. |
| `reports` | `reports` | `targetId` string -> uuid. |

No data is copied: production starts empty (owner decision 2026-11-05). Atlas is archived and kept during the
rollback window.

## 6. V1 DDL (draft)
Draft for `V1__baseline.sql`. It follows the recommendation of OPEN-1 to OPEN-10 and changes if the owner picks
otherwise. It applied cleanly to a throwaway `postgres:18` (18.7) container on 2026-12-03, and
`rooms_member_count_ck` rejected an over-capacity row. The foundation ticket adds a schema IT that migrates it
and checks that each constraint rejects a bad row.

```sql
-- V1__baseline.sql (draft, CM-123)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;                                   -- OPEN-5

CREATE FUNCTION immutable_unaccent(text) RETURNS text                      -- OPEN-5
    LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
    AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

CREATE TABLE users (
    id          uuid        NOT NULL,
    provider    text        NOT NULL,
    provider_id text        NOT NULL,
    email       text,
    name        text,
    avatar_url  text,
    created_at  timestamptz NOT NULL,
    updated_at  timestamptz NOT NULL,
    CONSTRAINT users_pk PRIMARY KEY (id),
    CONSTRAINT users_provider_uk UNIQUE (provider, provider_id)
);
CREATE INDEX users_email_idx ON users (email);
CREATE INDEX users_name_trgm_idx ON users
    USING gin (lower(immutable_unaccent(name)) gin_trgm_ops);              -- OPEN-5

CREATE TABLE rooms (
    id                  uuid        NOT NULL,
    type                text        NOT NULL,
    state               text        NOT NULL DEFAULT 'ACTIVE',
    name                text,
    description         text,
    created_by          uuid        NOT NULL,
    max_participants    integer     NOT NULL,
    member_count        integer     NOT NULL DEFAULT 0,
    member_key          text,
    allow_file_sharing  boolean     NOT NULL DEFAULT false,
    allow_guest_users   boolean     NOT NULL DEFAULT false,
    moderation_required boolean     NOT NULL DEFAULT false,
    welcome_message     text,
    is_active           boolean     NOT NULL DEFAULT true,
    deleted_at          timestamptz,
    created_at          timestamptz NOT NULL,
    updated_at          timestamptz NOT NULL,
    last_activity_at    timestamptz NOT NULL,
    last_message_id     uuid,                                              -- OPEN-1
    last_message_seq    bigint      NOT NULL DEFAULT 0,                    -- OPEN-2
    CONSTRAINT rooms_pk PRIMARY KEY (id),
    CONSTRAINT rooms_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT rooms_type_ck  CHECK (type IN ('PUBLIC', 'PRIVATE', 'DIRECT_MESSAGE')),   -- OPEN-4
    CONSTRAINT rooms_state_value_ck CHECK (state IN ('ACTIVE', 'REQUESTED')),             -- OPEN-4
    CONSTRAINT rooms_state_ck CHECK (state = 'ACTIVE' OR type = 'DIRECT_MESSAGE'),
    CONSTRAINT rooms_member_count_ck CHECK (
        member_count >= 0 AND (max_participants <= 0 OR member_count <= max_participants)),
    CONSTRAINT rooms_dm_capacity_ck CHECK (type <> 'DIRECT_MESSAGE' OR max_participants = 2),
    CONSTRAINT rooms_member_key_ck CHECK (member_key IS NULL OR type = 'DIRECT_MESSAGE'),
    CONSTRAINT rooms_deleted_ck CHECK (is_active = (deleted_at IS NULL)),
    CONSTRAINT rooms_description_ck CHECK (char_length(description) <= 500),
    CONSTRAINT rooms_welcome_message_ck CHECK (char_length(welcome_message) <= 500),
    CONSTRAINT rooms_last_message_seq_ck CHECK (last_message_seq >= 0)    -- OPEN-2
);
CREATE UNIQUE INDEX rooms_member_key_uk ON rooms (member_key) WHERE member_key IS NOT NULL;
CREATE INDEX rooms_name_trgm_idx ON rooms
    USING gin (lower(immutable_unaccent(name)) gin_trgm_ops) WHERE is_active;   -- OPEN-5

CREATE TABLE room_members (
    room_id      uuid        NOT NULL,
    user_id      uuid        NOT NULL,
    role         text        NOT NULL,
    joined_at    timestamptz NOT NULL,
    last_read_at timestamptz NOT NULL,
    hidden_at    timestamptz,
    CONSTRAINT room_members_pk PRIMARY KEY (room_id, user_id),
    CONSTRAINT room_members_room_fk FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
    CONSTRAINT room_members_user_fk FOREIGN KEY (user_id) REFERENCES users (id),
    CONSTRAINT room_members_role_ck CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER'))         -- OPEN-4
);
CREATE INDEX room_members_user_idx ON room_members (user_id, room_id);
CREATE UNIQUE INDEX room_members_one_owner_uk ON room_members (room_id) WHERE role = 'OWNER';   -- OPEN-8

CREATE TABLE messages (
    id                   uuid        NOT NULL,
    room_id              uuid        NOT NULL,
    seq                  bigint      NOT NULL,                             -- OPEN-2
    sender_id            uuid,
    client_message_id    text,
    type                 text        NOT NULL,
    content              text        NOT NULL,
    created_at           timestamptz NOT NULL,
    updated_at           timestamptz NOT NULL,
    is_updated           boolean     NOT NULL DEFAULT false,
    is_deleted           boolean     NOT NULL DEFAULT false,
    reply_to_message_id  uuid,
    reply_to_sender_id   uuid,
    reply_to_sender_name text,
    reply_to_preview     text,
    reply_to_type        text,
    CONSTRAINT messages_pk PRIMARY KEY (id),
    CONSTRAINT messages_id_room_uk UNIQUE (id, room_id),
    CONSTRAINT messages_room_seq_uk UNIQUE (room_id, seq),                 -- OPEN-2
    CONSTRAINT messages_room_fk FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
    CONSTRAINT messages_sender_fk FOREIGN KEY (sender_id) REFERENCES users (id),
    CONSTRAINT messages_reply_fk FOREIGN KEY (reply_to_message_id, room_id) REFERENCES messages (id, room_id),
    CONSTRAINT messages_type_ck CHECK (type IN ('TEXT', 'IMAGE', 'VIDEO', 'VOICE', 'FILE', 'SYSTEM')),   -- OPEN-4
    CONSTRAINT messages_reply_type_ck CHECK (reply_to_type IN ('TEXT', 'IMAGE', 'VIDEO', 'VOICE', 'FILE', 'SYSTEM')),
    CONSTRAINT messages_system_sender_ck CHECK ((type = 'SYSTEM') = (sender_id IS NULL)),
    CONSTRAINT messages_content_ck CHECK (char_length(content) <= 5000),
    CONSTRAINT messages_reply_preview_ck CHECK (char_length(reply_to_preview) <= 120),
    CONSTRAINT messages_reply_snapshot_ck CHECK (reply_to_message_id IS NOT NULL OR (
        reply_to_sender_id IS NULL AND reply_to_sender_name IS NULL
        AND reply_to_preview IS NULL AND reply_to_type IS NULL)),
    CONSTRAINT messages_seq_ck CHECK (seq > 0)                             -- OPEN-2
);
CREATE UNIQUE INDEX messages_client_id_uk ON messages (room_id, sender_id, client_message_id)
    WHERE client_message_id IS NOT NULL;
CREATE INDEX messages_unread_idx ON messages (room_id, created_at)
    WHERE type <> 'SYSTEM' AND NOT is_deleted;
-- OPEN-2 option (a) instead of seq: drop the seq column, messages_room_seq_uk and messages_seq_ck, and add
-- CREATE INDEX messages_room_created_id_idx ON messages (room_id, created_at DESC, id DESC);

-- Circular reference rooms <-> messages, added once both tables exist.                                    -- OPEN-1
ALTER TABLE rooms ADD CONSTRAINT rooms_last_message_fk
    FOREIGN KEY (last_message_id, id) REFERENCES messages (id, room_id)
    ON DELETE SET NULL (last_message_id);

CREATE TABLE message_reactions (
    message_id uuid        NOT NULL,
    room_id    uuid        NOT NULL,                                       -- OPEN-3
    user_id    uuid        NOT NULL,
    emoji      text        NOT NULL,
    created_at timestamptz NOT NULL,
    CONSTRAINT message_reactions_pk PRIMARY KEY (message_id, user_id),
    CONSTRAINT message_reactions_message_fk FOREIGN KEY (message_id, room_id)
        REFERENCES messages (id, room_id) ON DELETE CASCADE,               -- OPEN-3
    CONSTRAINT message_reactions_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE INDEX message_reactions_message_created_idx
    ON message_reactions (message_id, created_at DESC, user_id DESC);
CREATE INDEX message_reactions_room_idx ON message_reactions (room_id);    -- OPEN-3
-- OPEN-3 option (b): drop room_id and message_reactions_room_idx; FK (message_id) REFERENCES messages (id).

CREATE TABLE membership_requests (
    id             uuid        NOT NULL,
    kind           text        NOT NULL,
    room_id        uuid        NOT NULL,
    inviter_id     uuid        NOT NULL,
    target_user_id uuid        NOT NULL,
    status         text        NOT NULL,
    pair_key       text,
    created_at     timestamptz NOT NULL,
    expires_at     timestamptz NOT NULL,
    decided_at     timestamptz,
    cooldown_until timestamptz,
    CONSTRAINT membership_requests_pk PRIMARY KEY (id),
    CONSTRAINT membership_requests_room_fk FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
    CONSTRAINT membership_requests_inviter_fk FOREIGN KEY (inviter_id) REFERENCES users (id),
    CONSTRAINT membership_requests_target_fk FOREIGN KEY (target_user_id) REFERENCES users (id),
    CONSTRAINT membership_requests_kind_ck CHECK (kind IN ('INVITE', 'DM_REQUEST')),                     -- OPEN-4
    CONSTRAINT membership_requests_status_ck CHECK (
        status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED')),                            -- OPEN-4
    CONSTRAINT membership_requests_pair_key_ck CHECK ((kind = 'DM_REQUEST') = (pair_key IS NOT NULL)),
    CONSTRAINT membership_requests_cooldown_ck CHECK (
        cooldown_until IS NULL OR (kind = 'DM_REQUEST' AND status = 'DECLINED')),
    CONSTRAINT membership_requests_self_ck CHECK (inviter_id <> target_user_id)
);
CREATE UNIQUE INDEX membership_requests_room_target_pending_uk
    ON membership_requests (room_id, target_user_id) WHERE status = 'PENDING';
CREATE INDEX membership_requests_target_kind_status_idx ON membership_requests (target_user_id, kind, status);
CREATE INDEX membership_requests_room_status_idx ON membership_requests (room_id, status);
CREATE INDEX membership_requests_pair_cooldown_idx
    ON membership_requests (pair_key, cooldown_until) WHERE pair_key IS NOT NULL;
CREATE INDEX membership_requests_pending_expiry_idx
    ON membership_requests (expires_at) WHERE status = 'PENDING';

CREATE TABLE user_blocks (
    blocker_id uuid        NOT NULL,
    blocked_id uuid        NOT NULL,
    created_at timestamptz NOT NULL,
    CONSTRAINT user_blocks_pk PRIMARY KEY (blocker_id, blocked_id),
    CONSTRAINT user_blocks_blocker_fk FOREIGN KEY (blocker_id) REFERENCES users (id),
    CONSTRAINT user_blocks_blocked_fk FOREIGN KEY (blocked_id) REFERENCES users (id),
    CONSTRAINT user_blocks_self_ck CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_blocked_blocker_idx ON user_blocks (blocked_id, blocker_id);

CREATE TABLE reports (
    id          uuid        NOT NULL,
    reporter_id uuid        NOT NULL,
    target_type text        NOT NULL,
    target_id   uuid        NOT NULL,
    reason      text        NOT NULL,
    note        text,
    created_at  timestamptz NOT NULL,
    CONSTRAINT reports_pk PRIMARY KEY (id),
    CONSTRAINT reports_reporter_fk FOREIGN KEY (reporter_id) REFERENCES users (id),
    CONSTRAINT reports_reporter_target_uk UNIQUE (reporter_id, target_type, target_id),
    CONSTRAINT reports_target_type_ck CHECK (target_type IN ('USER', 'MESSAGE', 'ROOM')),                 -- OPEN-4
    CONSTRAINT reports_reason_ck CHECK (reason IN ('SPAM', 'HARASSMENT', 'INAPPROPRIATE', 'OTHER')),      -- OPEN-4
    CONSTRAINT reports_note_ck CHECK (char_length(note) <= 500)
);
CREATE INDEX reports_target_idx ON reports (target_type, target_id);
```

## 7. Verification (for the migration tickets)
- Schema IT: Flyway migrates an empty `postgres:18`; one test per CHECK, unique and FK constraint shows it rejects
  a bad row.
- `@DataJpaTest` slices with Testcontainers PostgreSQL (no H2), including `ddl-auto=validate` passing.
- Concurrency ITs kept: `RoomMembershipIT` (20 threads, capacity 10, exactly 10), `RoomOwnershipIT`, concurrent
  clientMessageId, concurrent first reaction.
- `EXPLAIN` of history, unread aggregation, membership check and search in the performance ticket.

## 8. `openspec/specs` requirements that need a MODIFIED delta
These requirements name Mongo storage or the ADR-0005 mechanism. The `migrate-to-postgres` change must carry a
`MODIFIED` delta for each, keyed on the exact header below.

| Spec | `### Requirement:` header (verbatim) | What names Mongo |
|---|---|---|
| `core-chat-loop` | `Room list query budget` | index `{chatRoomId, createdAt, _id}`; atomic `$set` of `lastActivityAt`/`lastMessage`; "no multi-document transaction (ADR-0005 style)"; "one unread count per room" (becomes one aggregated query) |
| `membership-consent-safety` | `Consent and safety storage` | "Storage SHALL use the collections `membership_requests`, `user_blocks` and `reports`" |
| `message-reactions` | `AC-015-2 Reaction storage` | "a `reactions` collection `{messageId, roomId, ...}`", "unique index ... declared on the entity", "no destructive migration" (fresh start) |
| `contextual-reply` | `Reply security and storage` | "the existing `(chatRoomId, createdAt, _id)` index" and the `messages.replyTo` subdocument |
| `local-candidate-preview` | `AC-012-1 Isolated preview stack` | "fresh owned Mongo and Redis" |
| `chat-rooms` | `AC-002-8 Atomic membership` | "Status: implemented (CM-028, ADR-0005)"; behaviour unchanged, reference moves to ADR-0009 |
| `membership-consent-safety` | `AC-009-2 Accept an invitation` | "as in ADR-0005"; scenario "Seat reservation fails" says "set back to PENDING (compensation)"; result unchanged, mechanism becomes a rollback |

Conditional deltas:
- `user-search`: an ADDED or MODIFIED requirement for accent-insensitive matching if OPEN-5 (b) or (c) is chosen.

No delta needed (storage-neutral wording):
- `memberKey` in `direct-messages` (`AC-003-2 One DM per pair`, `DM edge cases and authorization`) and
  `membership-consent-safety` (`AC-009-9`, `AC-009-12`, `AC-009-13`): the column keeps its meaning as `member_key`.
- `messaging-realtime`: the `(chatRoomId, senderId, clientMessageId)` idempotency key and the payload field names
  in `AC-004-3 Send a message` are API names, not storage.
- `user-search` `AC-006-4 Literal matching`: still holds; the implementation escapes `LIKE` wildcards instead of
  regex characters.

Purpose and preamble text (not requirements; update in the same change): the "Related: ADR-0005" lines in
`chat-rooms`, `contextual-reply`, `direct-messages` and `membership-consent-safety`; the `participants.isMuted`
note in `membership-consent-safety` (OPEN-9).
