# messaging-realtime Specification

## Purpose
Members exchange messages in real time over STOMP on a plain WebSocket, never lose a message that the server confirmed, and see a clear state for messages that failed.
Converted 1:1 from `docs/specs/SPEC-004-messaging-realtime.md` (Approved). Related: ADR-0003, ADR-0004, `docs/design/websocket-protocol.md`, `docs/design/error-handling.md`.
Out of scope: attachments, edits and read receipts; message fan-out across several backend instances (one broker per instance today). Reply and reactions are specified in `contextual-reply` and `message-reactions`.
Room topics are `/topic/rooms/{roomId}` (CM-042); the inbound destination is `/app/chat.sendMessage`.
Decisions: idempotent sends are specified in SPEC-008 AC-008-13 (CM-068), keyed on `(chatRoomId, senderId, clientMessageId)` (D-12). Ordering by app-side `Instant.now()` is accepted because v0 runs one backend instance; cross-instance ordering and `after=` catch-up are v1 (D-11). History of a soft-deleted room answers 403 in v0 (D-13).

## Requirements

### Requirement: AC-004-1 Authenticated CONNECT
STOMP CONNECT SHALL require a valid single-use token (ADR-0004); a missing, invalid or reused token SHALL get an ERROR frame and the connection SHALL close.

#### Scenario: Missing or reused token
- **WHEN** a client connects without a token, or with a token already used
- **THEN** it receives an ERROR frame and the connection closes
- Tests: `StompMessagingIT#connect_missingToken_receivesErrorAndCloses`, `StompMessagingIT#connect_reusedToken_receivesErrorAndCloses`, `AuthChannelInterceptorTest#preSend_reusedToken_rejectsSecondConnect`

### Requirement: AC-004-2 Room subscription for members only
SUBSCRIBE `/topic/rooms/{roomId}` SHALL succeed only for members of an active room.

#### Scenario: Non-member subscribes
- **WHEN** a non-member subscribes to a room's messages or typing topic
- **THEN** the subscription is denied and the connection receives an error and closes
- Tests: `AuthChannelInterceptorTest#preSend_nonMemberSubscription_deniesRoomMessagesAndTyping`, `StompMessagingIT#subscribe_nonMember_receivesErrorAndCloses`

### Requirement: AC-004-3 Send a message
SEND `{content, clientMessageId}` SHALL take the sender from the Principal, SHALL accept content of 1-5000 characters, and SHALL persist the message before broadcasting `{id, clientMessageId, roomId, sender, content, createdAt (ISO-8601 UTC)}`. Current field names are `tempId`, `chatRoomId` and `senderId`/`senderName`. Only `TEXT` is accepted from clients (CM-056).

#### Scenario: Valid message
- **WHEN** a member sends a valid message
- **THEN** it is persisted before it is broadcast, with UTC instants and the frontend flag names
- Tests: `ChatWebSocketControllerAuthTest#sendMessage_validMessage_persistsBeforeBroadcast`, `MessageServiceTest#serialize_messageResponse_usesUtcInstantAndFrontendFlagNames`

#### Scenario: Forged sender
- **WHEN** the payload names another sender
- **THEN** the message is saved and broadcast with the Principal's identity
- Test: `ChatWebSocketControllerAuthTest#sendMessage_forgedSender_savesAndBroadcastsPrincipalIdentity`

#### Scenario: Invalid content or type
- **WHEN** the content has 5001 characters, or the type is `SYSTEM`
- **THEN** an error is reported and nothing is saved or broadcast
- Tests: `ChatWebSocketControllerValidationTest#sendMessage_contentOf5001Characters_reportsErrorWithoutSavingOrBroadcasting`, `ChatWebSocketControllerValidationTest#sendMessage_systemMessageType_reportsErrorWithoutSavingOrBroadcasting`

### Requirement: AC-004-4 Private send errors
On a failure (not a member, invalid content, rate limit) only the sender SHALL receive `/user/queue/errors {clientMessageId, code, message}` (currently `tempId`; `code` since CM-056).

#### Scenario: Send fails
- **WHEN** saving fails, the content is oversized, or the chat rate limit is exceeded
- **THEN** only the sender receives a private error, and nothing is broadcast
- Tests: `ChatWebSocketControllerAuthTest#sendMessage_saveFailure_sendsPrivateErrorWithoutBroadcast`, `StompMessagingIT#sendMessage_oversizedContent_deliversPrivateErrorOnlyToSender`, `WsRateLimitInterceptorTest#preSend_chatOverLimit_dropsFrameAndSendsRateLimitedErrorWithTempId`

### Requirement: AC-004-5 Optimistic message states
On the client, an optimistic message SHALL go from `sending` to `sent` when the echo with the same id arrives, or to `failed` on an error or after 10 s; a failed message SHALL offer Resend and Discard (CM-029, CM-046).

#### Scenario: Echo, error or timeout
- **WHEN** the echo arrives, an error arrives, or 10 s pass without either
- **THEN** the message becomes `sent`, `failed`, or `failed` respectively, and a failed message can be resent or discarded
- Tests: `hooks/reducers/messageReducer.test.ts`, `hooks/reducers/messageReducer.resend.test.ts`, `components/chat/MessageList.states.test.tsx`

### Requirement: AC-004-6 Paged history
`GET /rooms/{id}/messages?before=<cursor>&limit=50` SHALL return messages in time order with `nextCursor`, and scrolling up SHALL load more (CM-044). Messages with the same `createdAt` SHALL page without gaps or duplicates, and soft-deleted messages SHALL be excluded.

#### Scenario: Newest page and malformed cursor
- **WHEN** a member asks for history without a cursor, or with a malformed cursor
- **THEN** the newest page is returned with `nextCursor`, or a 400 ProblemDetail
- Tests: `MessageControllerWebMvcTest#getMessages_noCursor_returnsNewestPageWithNextCursor`, `MessageControllerWebMvcTest#getMessages_malformedCursor_returns400Problem`

#### Scenario: Paging rules
- **WHEN** pages are read with an oversized limit, ties on `createdAt`, or soft-deleted messages
- **THEN** the limit is clamped, sender names load in one query, ties page without gaps or duplicates, and deleted messages are excluded
- Tests: `MessageServiceTest#getMessages_oversizedOrInvalidLimit_clampsLimit`, `MessageServiceTest#getMessages_pageOfMessages_loadsSenderNamesInOneQuery`, `MessageRepositoryIT#findPage_sameCreatedAt_pagesWithoutGapsOrDuplicates`, `MessageRepositoryIT#findPage_softDeletedMessages_areExcluded`

### Requirement: AC-004-7 Reconnect
The client SHALL reconnect with backoff, re-subscribe, and fetch missed messages, and the UI SHALL show "Reconnecting…". Missed messages are recovered by refetching the newest page and merging by message id (CM-045); `after=` catch-up is not implemented (v1, D-11).

#### Scenario: Network drop
- **WHEN** the connection drops and comes back
- **THEN** the client re-subscribes and merges the newest page by message id
- Test: frontend `lib/realtime/stompSession.test.ts`

### Requirement: AC-004-8 Room switch isolation
Switching rooms SHALL drop the old room's subscriptions, and messages of another room SHALL never show in the current view (CM-013, CM-045).

#### Scenario: Message for another room arrives
- **WHEN** a message for a room other than the open one arrives
- **THEN** it does not appear in the current view
- Test: frontend `hooks/reducers/messageReducer.test.ts`

### Requirement: Messaging edge cases and security
Identity SHALL always come from the STOMP Principal; SUBSCRIBE and SEND SHALL go through allowlists (`AuthChannelInterceptor`); errors SHALL be private to the sender. Content with HTML is rendered as text. Per-user inbound limits apply as in `rate-limiting` AC-007-3. Logs carry `requestId`/`userId`, never message content (CM-051b).

#### Scenario: Foreign origin handshake
- **WHEN** a WebSocket handshake comes from a foreign `Origin`
- **THEN** it is rejected with 403
- Test: `StompMessagingIT#handshake_foreignOrigin_rejectedWith403`
