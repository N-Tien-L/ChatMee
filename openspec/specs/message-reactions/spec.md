# message-reactions Specification

## Purpose
Members react to a message with an emoji, see counts and who reacted, and see changes live, Messenger-style: a quick bar of six defaults plus a full emoji picker.
Converted 1:1 from `docs/specs/SPEC-015-message-reactions.md` (Approved by the owner 2026-10-31; implemented in CM-117 backend and CM-118 frontend, merged 2026-11-04). Related: SPEC-004, SPEC-007, SPEC-009, SPEC-014, `docs/design/websocket-protocol.md`, `docs/design/data-model.md`.
Out of scope: custom emoji or stickers, reactions on system messages, reaction notifications or unread effects, per-room emoji restrictions, and moderation tooling. Older clients ignore the new event and field.
Decisions (owner, 2026-10-31): one reaction per user, including toggle-off on re-select and change on a different pick; the `(messageId, userId)` unique index; reacting to one's own messages is allowed.
Protocol: three REST endpoints under `/api/v1/rooms/{roomId}/messages/{messageId}/`, the `REACTION_UPDATED` room event, and `ChatMessageResponse.reactions`.

## Requirements

### Requirement: AC-015-1 One reaction per user per message
`PUT .../reaction {emoji}` SHALL set the caller's reaction and replace any previous one (a different emoji changes the reaction, never adds a second), and repeating the same PUT SHALL be idempotent. `DELETE .../reaction` SHALL remove it and SHALL be idempotent. In the UI, selecting the emoji the user already has SHALL undo it (DELETE), and selecting another SHALL change it (PUT).

#### Scenario: Replace, repeat and delete
- **WHEN** a user reacts with another emoji, repeats the same reaction, or deletes twice
- **THEN** one reaction remains, nothing changes, and the delete stays idempotent
- Tests: `react_replaceExisting_keepsOne`, `react_sameEmoji_idempotent`, `react_delete_idempotent`

#### Scenario: Reselect in the UI
- **WHEN** the user selects their current emoji, or another emoji
- **THEN** the reaction is removed, or changed
- Tests: `useRoomMessage.reactions.test.ts#reactions_reselectSame_removes`, `useRoomMessage.reactions.test.ts#reactions_selectOther_changes`; E2E `reactions.spec.ts`

### Requirement: AC-015-2 Reaction storage
Storage SHALL be a `reactions` collection `{messageId, roomId, userId, emoji, createdAt}` with a unique index on `(messageId, userId)`, declared on the entity, with no destructive migration. Two concurrent PUTs by one user SHALL leave one row.

#### Scenario: Second reaction row
- **WHEN** a second row for the same message and user is inserted
- **THEN** the unique index rejects it
- Test: `ReactionRepositoryIT#uniqueIndex_rejectsSecondReaction`

### Requirement: AC-015-3 Emoji validation
An emoji SHALL be exactly one grapheme cluster of at most 32 UTF-8 bytes, where every code point is an emoji symbol, ZWJ, VS16, skin-tone modifier, regional indicator or keycap component from an explicit allow-list of ranges (JDK 17 has no `\p{IsEmoji}`); anything else SHALL return 400. The quick-bar default set is frontend-only. Because the JDK 17 `BreakIterator` splits ZWJ sequences, "one cluster" is checked with an explicit emoji-sequence grammar over the same allow-list.

#### Scenario: Valid and invalid emoji
- **WHEN** the value is text, several emoji, control characters, or a ZWJ or skin-tone sequence
- **THEN** the first three return 400, and the sequence is accepted if it is one cluster within 32 bytes
- Tests: `react_invalidEmoji_400`, `react_zwjSequence_accepted`, `react_multipleGraphemes_400`, `EmojiValidatorTest`

### Requirement: AC-015-4 Reaction authorization
Only an active member of the room SHALL react or read reactions; a non-member, unknown room or unknown message SHALL return 404. Reacting in a DM blocked either way SHALL return 403 under the existing block rules. System and deleted messages SHALL return 400 or 404.

#### Scenario: Rejected reactions
- **WHEN** a non-member reacts, a user reacts in a blocked DM, or a user reacts to a system message
- **THEN** the responses are 404, 403, and a rejection
- Tests: `react_nonMember_404`, `react_blockedDm_forbidden`, `react_systemMessage_rejected`

### Requirement: AC-015-5 Reaction summary in messages
`ChatMessageResponse.reactions` SHALL be `[{emoji, count, reactedByMe}]`, the top 6 by count (ties by first reaction time), computed with one batched query per history page.

#### Scenario: History page
- **WHEN** a member reads a history page
- **THEN** each message carries its summary, loaded in one batched query
- Tests: `history_includesReactionSummary`, `history_reactionQuery_isBatched`

### Requirement: AC-015-6 Who reacted
`GET .../reactions?emoji=&cursor=&limit=` SHALL list who reacted (user id, display name, emoji, createdAt), newest first, cursor-paged, for members only.

#### Scenario: Filtered list
- **WHEN** a member lists reactions filtered by emoji
- **THEN** a paged, newest-first list is returned
- Test: `reactions_list_pagedAndFiltered`

### Requirement: AC-015-7 Live reaction event
After a change the server SHALL publish `REACTION_UPDATED {messageId, summary}` on the existing `/topic/rooms/{roomId}`; the summary SHALL carry counts only (never `reactedByMe`, which is computed per client). No new destination.

#### Scenario: Reaction changes
- **WHEN** a member reacts
- **THEN** the room receives `REACTION_UPDATED` with counts
- Test: `react_publishesRoomEvent`

### Requirement: AC-015-8 Reaction rate limit
Reaction writes SHALL use the existing HTTP rate limiter (429 over the limit), which fails open when Redis is down.

#### Scenario: Over the limit
- **WHEN** a user exceeds the REST limit with reaction writes
- **THEN** the response is 429
- Test: `react_rateLimited_429`

### Requirement: AC-015-9 Optimistic reactions
The client SHALL apply reactions optimistically, reconcile with the event, and after reconnect treat the history refetch as authoritative for loaded messages. Only the newest page is refetched on reconnect; older loaded pages keep their last known counts until the next event.

#### Scenario: Error, event and reconnect
- **WHEN** a reaction request fails, a room event arrives, or the client reconnects
- **THEN** the optimistic state rolls back, counts apply while the user's own reaction is kept, and state converges after reconnect
- Tests: `useRoomMessage.reactions.test.ts#reactions_optimisticRollbackOnError`, `#reactions_reconnect_converges`, `#reactions_roomEvent_appliesCountsAndKeepsMine`, `#reactions_roomEventDuringOwnRequest_waitsForResponse`; E2E `reactions.spec.ts`

### Requirement: AC-015-10 Reaction UI
The UI SHALL offer a quick bar of 👍 ❤️ 😂 😮 😢 😡 plus "+" opening a full, lazy-loaded picker (Dialog on desktop, bottom Sheet on mobile); chips SHALL appear under the bubble; tapping a chip SHALL open the who-reacted sheet; the layout SHALL work at 360 px.

#### Scenario: Quick bar, picker and mobile
- **WHEN** two members react through the quick bar and picker, and a mobile user opens who-reacted
- **THEN** both see live updates, and on mobile the chips fit and the list opens as a drawer
- Tests: `reactions.spec.ts#reactions_quickBarPickerAndWhoReacted_updateLiveForBothMembers`, `reactions.spec.ts#reactions_mobile_chipsFitAndWhoReactedOpensAsDrawer`, `MessageList.reactions.test.tsx#*`

### Requirement: AC-015-11 Reaction cleanup
Deleting a message or room SHALL remove its reactions; a left or removed member's reactions SHALL stay until the message is deleted. No message deletion API exists yet, so only the room part has a code path.

#### Scenario: Room deleted
- **WHEN** a room is deleted
- **THEN** its reactions are removed
- Tests: `deleteMessage_removesReactions`, `ReactionRepositoryIT#deleteRoom_removesReactions`, `ChatRoomServiceTest`

### Requirement: Reaction security
Identity SHALL come from the principal only; membership and DM-block checks SHALL mirror history reads; the who-reacted list SHALL expose only names already visible to room members; emoji values SHALL be validated server-side and rendered as text. One extra batched query per history page is accepted, and the picker library (`frimousse`) is lazy-loaded.

#### Scenario: Event before optimistic settle
- **WHEN** a room event arrives before the optimistic update settles
- **THEN** counts converge to the server summary
