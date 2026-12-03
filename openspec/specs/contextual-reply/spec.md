# contextual-reply Specification

## Purpose
A person can reply to a specific earlier message in the same room. The reply shows a short quote of the original, and tapping the quote jumps to it even when it is far back in history and not loaded.
Converted 1:1 from `docs/specs/SPEC-014-contextual-reply.md` (Approved by the owner 2026-10-31; implemented in CM-114 backend and CM-115 frontend, merged 2026-11-04). Related: SPEC-004, SPEC-008, ADR-0005, `docs/design/websocket-protocol.md`, `docs/design/data-model.md`. Amends `messaging-realtime` and `core-chat-loop` additively.
Out of scope: threads or nested views, replying across rooms, forwarding, editing a reply's target, quoting media (the preview shows a type label), and live updates of a quote after the original changes.
Protocol: `ChatMessageRequest.replyToMessageId` (STOMP `/app/chat.sendMessage` payload), `ChatMessageResponse.replyTo`, and a REST context endpoint; no new STOMP destination.

## Requirements

### Requirement: AC-014-1 Reply target validation
`ChatMessageRequest` SHALL accept an optional `replyToMessageId` (max 64 characters). The server SHALL reject, with a generic validation error, a target that does not exist, is in a different room, or is deleted; nothing is stored and the sender gets a private `VALIDATION_FAILED` error for the tempId.

#### Scenario: Invalid target
- **WHEN** a member replies to a message in another room, or to a deleted message
- **THEN** the send is rejected with a private validation error
- Tests: `sendMessage_replyToOtherRoom_rejected`, `sendMessage_replyToDeleted_rejected`

### Requirement: AC-014-2 Reply permissions
The sender SHALL be an active member who may send in the room, and the target SHALL be readable by the sender under the history rules; no new read right is created.

#### Scenario: Unreadable target
- **WHEN** a member replies to a message they cannot read
- **THEN** the send is rejected
- Test: `sendMessage_replyToUnreadable_rejected`

### Requirement: AC-014-3 Server-derived snapshot
The server SHALL derive and store on the message a `replyTo` snapshot `{messageId, senderId, senderName, preview, type}`; `preview` is the target content truncated to 120 characters (empty for non-text, where the client shows `type`). Clients SHALL NOT be able to supply any of these values.

#### Scenario: Snapshot stored
- **WHEN** a member sends a valid reply, including one whose payload carries a forged snapshot
- **THEN** the stored snapshot is derived by the server and the payload snapshot is ignored
- Tests: `sendMessage_reply_storesServerDerivedSnapshot`, `sendMessage_replyPayloadSnapshotIgnored`

### Requirement: AC-014-4 Snapshot in responses
`replyTo` SHALL be nullable, absent on legacy messages, and returned in history pages and the room broadcast. Idempotent retries (same `tempId`) SHALL keep the original snapshot.

#### Scenario: Retry and legacy message
- **WHEN** a reply is retried with the same tempId, or a legacy message is read
- **THEN** the original snapshot is kept, and the legacy message has `replyTo` null
- Tests: `sendMessage_replyRetry_keepsSnapshot`, `history_legacyMessage_replyToNull`

### Requirement: AC-014-5 Deleted original
If the original is later deleted, the server SHALL redact the snapshot preview in responses, and clients SHALL render "Original message unavailable" with the jump disabled. A snapshot name stays shown when the original sender left the room.

#### Scenario: Original deleted after reply
- **WHEN** history is read after the reply target was deleted
- **THEN** the preview is redacted
- Test: `history_replyToDeletedTarget_redactsPreview`

### Requirement: AC-014-6 Context window endpoint
`GET /api/v1/rooms/{roomId}/messages/{messageId}/context?limit=n` SHALL return the target and up to `n` (default 20, max 50) messages before and after, ordered by `(createdAt, id)`, as `{messages, targetId, hasBefore, hasAfter, beforeCursor, afterCursor}`, where `beforeCursor` is accepted by the history `before` parameter. A non-member, unknown room, unknown message, unreadable or deleted target SHALL return 404.

#### Scenario: Context rules
- **WHEN** a non-member asks for context, timestamps tie, or the limit is too large
- **THEN** the response is 404, the order is stable by id, or the limit is clamped
- Tests: `context_nonMember_returns404`, `context_tiedTimestamps_ordersStably`, `context_limitClamped`, `MessageReplyServiceTest`, `MessageRepositoryIT#context_tiedTimestamps_ordersStably`, `MessageControllerWebMvcTest#getMessageContext_*`

### Requirement: AC-014-7 Reply chip
The client SHALL show a reply chip above the composer with cancel; sending SHALL clear it and a failed send SHALL keep it.

#### Scenario: Cancel and failure
- **WHEN** the user cancels the chip, or the send fails
- **THEN** the chip is removed, or kept
- Test: `reply_chip_cancelAndKeepOnFailure`

### Requirement: AC-014-8 Jump to the original
Tapping a quote SHALL scroll to and highlight a loaded original. If it is not loaded, the client SHALL load the context window as a detached segment (never presented as continuous with the live tail, per CM-095) and offer "Jump to latest".

#### Scenario: Original not loaded
- **WHEN** the user taps a quote of a message more than 100 messages back
- **THEN** a detached segment loads and "Jump to latest" is offered
- Tests: `reply_jumpUnloaded_loadsDetachedSegment`; E2E `reply.spec.ts`

### Requirement: AC-014-10 Swipe to reply
On touch devices, swiping a message right past a threshold SHALL start a reply with the same chip as the Reply action; it SHALL NOT conflict with scrolling or the tap-to-open actions menu, and a Reply action SHALL stay available for non-touch and assistive use.

#### Scenario: Swipe and scroll
- **WHEN** the user swipes a message right, or scrolls vertically
- **THEN** a reply starts, or nothing is triggered
- Tests: `reply_swipeRight_startsReply`, `reply_verticalScroll_doesNotTrigger`, `ChatInterface.reply.test.tsx`, `MessageList.reply.test.tsx`, `MessageActions.swipe.test.tsx`, E2E `tests/e2e/reply.spec.ts`

### Requirement: AC-014-9 Reply rate limit
Replying SHALL count against the existing send rate limit, with no new STOMP destination.

#### Scenario: Reply over the limit
- **WHEN** a member exceeds the chat limit with replies
- **THEN** the reply is rate limited like any send
- Test: `sendMessage_replyRateLimited`

### Requirement: Reply security and storage
Identity SHALL come from the principal; quoted content SHALL be read server-side and copied only after membership and readability checks. The context endpoint SHALL reuse the history membership check and add no `permitAll` path. Snapshot previews and names SHALL NOT be logged. The context query uses the existing `(chatRoomId, createdAt, _id)` index, and the snapshot is stored as the `messages.replyTo` subdocument.

#### Scenario: Context for an unreadable message
- **WHEN** a caller asks for context of a message they cannot read
- **THEN** the response is 404, identical to an unknown message
