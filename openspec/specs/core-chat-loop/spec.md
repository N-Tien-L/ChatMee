# core-chat-loop Specification

## Purpose
The core loop works end to end: sign in, find a person or room, talk, notice new messages in other conversations, and come back to reply. This covers realtime user events, the live room list with unread counts, member management, SYSTEM messages, consistent UI flows, and realtime robustness.
Converted 1:1 from `docs/specs/SPEC-008-mvp-v0.md` (Approved; amended 2026-10-12 when SPEC-009 joined v0, and 2026-10-16 for AC-008-16). Related: SPEC-009, ADR-0004, ADR-0006, `docs/plan/MVP_V0_PLAN.md`, `docs/audit/CM-003_WS_AUTH_FLOW_CONVERSATION_AUDIT.md`.
Out of scope (v1+, owner decision 2026-10-11): editing and deleting messages; manual ownership transfer; join requests, invite links, rejoin cooldown and room mute; room-scoped presence; a "new messages" divider; bans, moderation, group DMs, message search, cross-instance fan-out; push notifications; server-side revocation of open WebSockets on logout (CM-003 audit WS-A02..A04). The room settings `welcomeMessage`, `allowFileSharing`, `allowGuestUsers` and `moderationRequired` have no behaviour and are removed from the UI.
Release record: AC-008-12 (v0 release criteria, owner sign-off CM-067) is a process gate, kept in the legacy spec.
Known v0 gaps deferred to v1 (2026-10-16): in-order processing of one session's inbound frames (AC-008-16, WS-A14); a recipient's DM decline is not broadcast to their other tabs; a block sends no realtime event to the blocker's other tabs; `GET /rooms/{id}/members` has no `joinedAt` or order, so the next-owner name in the leave confirmation is best-effort. Late-arriving messages older than the read marker are accepted for v0 (D-11).

## Requirements

### Requirement: AC-008-1 Realtime user events
An authenticated user SHALL be able to SUBSCRIBE `/user/queue/events`, and the server SHALL send there, only to the affected user, the events `ROOM_ADDED`, `ROOM_REMOVED`, `ROOM_UPDATED` and `ROOM_ACTIVITY`. `{room}` SHALL be the same `ChatRoomResponse` as `GET /rooms` for that user (including `myRole` and `state`), and `preview` SHALL be at most 100 characters.

#### Scenario: Event catalogue
- **WHEN** the user creates or joins a room, accepts an invitation, or accepts a DM request
- **THEN** they receive `ROOM_ADDED {room}`
- **WHEN** they leave, are removed, the room is deleted, they hide a DM (other sessions), or their DM request is declined or expires
- **THEN** they receive `ROOM_REMOVED {roomId, reason: LEFT|REMOVED|DELETED|HIDDEN|DECLINED|EXPIRED}`
- **WHEN** name, description or capacity changes, their role changes, or their DM request becomes ACTIVE
- **THEN** they receive `ROOM_UPDATED {room}`
- **WHEN** a message is persisted in a room they belong to
- **THEN** they receive `ROOM_ACTIVITY {roomId, lastMessage{id, senderId, senderName, preview, createdAt}}`

#### Scenario: Subscription allowlist
- **WHEN** a user subscribes to `/user/queue/*`
- **THEN** only `/user/queue/events` and `/user/queue/errors` are allowed, and other queues are denied
- Test: `AuthChannelInterceptorTest#preSend_userEventsSubscription_allowsOwnQueueOnly`

#### Scenario: Lifecycle events
- **WHEN** a room is created, joined, updated or left
- **THEN** the affected users receive the expected envelope and payload
- Tests: `UserEventPublisherTest#lifecycleEvents_affectedUsers_deliverExpectedEnvelopeAndPayload`, `ChatRoomServiceTest#updateChatRoomById_creator_updatesSuccessfully`, `ParticipantServiceTest#joinRoom_publicRoom_addsMember`

#### Scenario: Activity fan-out
- **WHEN** a message is persisted in a room a member has not opened
- **THEN** every session of every member receives `ROOM_ACTIVITY`, non-members receive nothing, SYSTEM messages publish no activity, and one failed delivery is logged with metadata only while fan-out continues
- Tests: `UserEventsIT#sendMessage_unopenedRoom_deliversActivityToAllMemberSessionsButNotNonMember`, `MessageServiceTest#sendMessage_systemMessage_publishesNoActivity`, `UserEventPublisherTest#roomActivity_deliveryFails_logsMetadataOnlyAndContinuesFanout`

### Requirement: AC-008-2 Room list summary and order
`GET /api/v1/rooms` SHALL return per room `lastActivityAt`, `lastMessage` (same shape as above, or null), `unreadCount`, `myRole`, `state` (`ACTIVE|REQUESTED`) and `blocked`, SHALL exclude DMs hidden by the caller, and SHALL sort by `lastActivityAt` descending (rooms without messages use `createdAt`).

#### Scenario: Ordered list with summaries
- **WHEN** a user lists rooms with and without messages
- **THEN** each room carries its summary, unread count and role, sorted by activity with the `createdAt` fallback
- Tests: `ChatRoomControllerWebMvcTest#getRooms_activityOrder_includesSummaryUnreadAndMyRole`, `ChatRoomServiceTest#getList_activityAndCreatedAtFallback_sortsDescending`

#### Scenario: Activity summary update
- **WHEN** a text message is saved, or an older or equal activity write arrives
- **THEN** the room's summary matches the event, and an older write never replaces a newer summary
- Tests: `MessageServiceTest#sendMessage_savedText_updatesActivityWithSameSummaryAsEvent`, `ChatRoomRepositoryIT#updateActivity_olderOrEqualWrite_keepsLatestSummaryAndOtherFields`

### Requirement: AC-008-3 Read marker
`PUT /api/v1/rooms/{roomId}/members/me/read` SHALL set the caller's read marker to now, after which `unreadCount` is 0. Own messages, SYSTEM messages and deleted messages SHALL never count as unread. Non-members SHALL get 404.

#### Scenario: Mark read
- **WHEN** a member marks a room read, or a non-member tries to
- **THEN** the member gets 204 using the Principal, and the non-member gets 404
- Tests: `ChatRoomControllerWebMvcTest#markRead_member_usesPrincipalAndReturns204`, `ChatRoomControllerWebMvcTest#markRead_nonMember_returns404`

#### Scenario: Unread counting
- **WHEN** a room has mixed own, other, SYSTEM and deleted messages
- **THEN** only other members' live messages after the read marker count, a new member starts with a read marker, and the count resets after reading
- Tests: `ChatRoomServiceTest#toResponses_readMarker_countsUnreadAndIncludesRole`, `ChatRoomServiceTest#toResponses_missingReadMarker_returnsZeroWithoutCounting`, `RoomUnreadIT#unreadCount_mixedMessages_excludesOwnSystemDeletedAndResetsAfterRead`, `RoomUnreadIT#createParticipant_newMember_initializesReadMarker`

### Requirement: AC-008-4 Live room list
The client SHALL keep the list live from the user events: a new room appears; a removed room disappears, and if it is open the view shows "You are no longer a member" or "This room was deleted"; activity moves the room to the top and increments its badge unless the room is open and the tab is visible. The document title SHALL show the total unread count (CM-064, CM-086, CM-067).

#### Scenario: Events update the list
- **WHEN** `ROOM_ADDED`, `ROOM_REMOVED` or `ROOM_ACTIVITY` arrives
- **THEN** the room is upserted, removed with the matching ended view, or moved to the top with the right unread behaviour
- Tests: `chatRoomsStore.events.test.ts#handleUserEvent_roomAdded_upsertsRoom`, `chatRoomsStore.events.test.ts#handleUserEvent_roomRemovedReason%s_removesRoom`, `ChatInterface.ended.test.tsx#userEvent_roomRemoved%s_showsMatchingEndedView`, `chatRoomsStore.events.test.ts#applyActivity_otherUsersMessage_incrementsUnreadAndMovesRoomToTop`, `chatRoomsStore.events.test.ts#applyActivity_openRoomWhileVisible_keepsZeroUnreadAndMarksRead`, `chatRoomsStore.events.test.ts#applyActivity_openRoomWhileTabHidden_incrementsUnreadWithoutMarkingRead`

#### Scenario: Title shows unread total
- **WHEN** rooms have unread messages, or none
- **THEN** the title shows the total and clears when read, or shows the plain title
- Tests: `ChatRoomsList.title.test.tsx#render_unreadRooms_showsTotalInTitleAndClearsWhenRead`, `ChatRoomsList.title.test.tsx#render_noUnread_showsPlainTitle`

### Requirement: AC-008-5 Member list
`GET /api/v1/rooms/{roomId}/members` SHALL return `{id, name, avatarUrl, role}` for every member in at most two queries; non-members SHALL get 404.

#### Scenario: Member list contract
- **WHEN** a member lists members of a large room, or a non-member asks, or the room is inactive
- **THEN** the member gets the list read in two queries, the non-member gets 404, and an inactive room gives 404 before reading memberships
- Tests: `ChatRoomControllerWebMvcTest#getMembers_member_returnsMemberContractUsingPrincipal`, `ChatRoomControllerWebMvcTest#getMembers_nonMember_returns404`, `ParticipantServiceTest#getMembers_largeRoom_readsParticipantsAndUsersOnceWithoutPerMemberLookup`, `ParticipantServiceTest#getMembers_inactiveRoom_throws404BeforeReadingOrphanMemberships`

### Requirement: AC-008-6 Remove a member
`DELETE /api/v1/rooms/{roomId}/members/{userId}` SHALL let the OWNER remove anyone but themselves and an ADMIN remove MEMBERs only; DMs SHALL return 403; the removed user SHALL lose access immediately and get `ROOM_REMOVED`.

#### Scenario: Removal rules
- **WHEN** an owner removes an admin or themselves, an admin removes a member or an admin, or anyone removes in a DM
- **THEN** the responses are 204, 403, 204, 403 and 403
- Tests: `ChatRoomControllerAuthorizationTest#removeMember_ownerRemovingAdmin_returns204`, `ChatRoomControllerAuthorizationTest#removeMember_ownerRemovingSelf_returns403`, `ChatRoomControllerAuthorizationTest#removeMember_adminRemovingMember_returns204`, `ChatRoomControllerAuthorizationTest#removeMember_adminRemovingAdmin_returns403`, `ChatRoomControllerAuthorizationTest#removeMember_directRoom_returns403`

#### Scenario: Unknown target, non-member caller, revocation
- **WHEN** the target is not a member, the caller is not a member, or the removed user has open tabs
- **THEN** the first two get 404, and the removed tabs receive `ROOM_REMOVED` and no further room frames
- Tests: `ChatRoomControllerAuthorizationTest#removeMember_unknownTarget_returns404`, `ChatRoomControllerAuthorizationTest#removeMember_nonMemberCaller_returns404`, `SubscriptionRevocationIT#removeMember_subscribedTabs_receiveRemovedEventAndNoFurtherRoomFrames`

### Requirement: AC-008-7 Membership SYSTEM messages
Join (including an accepted invitation), leave and remove SHALL persist a SYSTEM message ("X joined", "X left", "A removed B") that is broadcast on `/topic/rooms/{roomId}` and appears in history; role and owner changes add "X is now an admin/a member/the owner" (CM-076). SYSTEM messages SHALL NOT count as unread and SHALL NOT move the room in the list.

#### Scenario: Membership change
- **WHEN** a member joins, leaves or is removed
- **THEN** a SYSTEM message is persisted before it is broadcast, appears in history, and never counts as unread
- Tests: `ParticipantServiceTest#membershipChanges_joinLeaveRemove_persistAndBroadcastSystemMessagesWithoutActivity`, `ParticipantServiceTest#postSystemMessage_membershipText_persistsBeforeBroadcastWithoutActivity`, `MessageRepositoryIT#membershipSystemMessages_persisted_appearInHistoryAndNeverCountUnread`

### Requirement: AC-008-8 Create and open flows
Creating a room or DM SHALL open it. Starting a DM that exists SHALL open the existing one and never duplicate it in the list. A new DM SHALL open in the request state ("Waiting for X to accept", one message allowed). "Message" actions SHALL exist on user search results and in the member list (CM-066, CM-079).

#### Scenario: Start a DM
- **WHEN** a user starts a DM with an existing or a new counterpart
- **THEN** the existing DM opens without creating another, or a DM request is created, listed once and opened
- Tests: `chatRoomsStore.test.ts#startDirectMessage_existingDm_returnsItWithoutCreatingAnother`, `chatRoomsStore.test.ts#startDirectMessage_newPerson_createsDmRequestAndListsItOnce`, `chatRoomsStore.events.test.ts#addRoom_roomAlreadyAddedByEvent_keepsOneRow`, `NewMessageDialog.test.tsx#start_existingConversation_opensItWithoutCreating`, `NewMessageDialog.test.tsx#start_newPerson_navigatesToCreatedDirectMessage`, `NewMessageDialog.test.tsx#start_newPerson_createsDirectMessageWithoutRoomName`, `RoomPanel.test.tsx#message_memberRow_opensDirectMessageWithThatMember`

#### Scenario: Requested DM view
- **WHEN** a requested DM is open
- **THEN** a waiting banner names the counterpart, one message is allowed, and the input is disabled after it with an explanation
- Tests: `ChatInterface.request.test.tsx#render_requestedDm_showsWaitingBannerWithCounterpartName`, `ChatInterface.request.test.tsx#send_requestedDmBeforeFirstMessage_allowsTheOneMessage`, `ChatInterface.request.test.tsx#render_requestedDmWithOwnLastMessage_disablesInputAndExplains`

### Requirement: AC-008-9 Actions follow the role
Room actions SHALL follow `myRole`, not `createdBy`: OWNER gets settings, invite, remove, change role, leave and delete; ADMIN gets invite, remove members and leave; MEMBER gets leave. DMs SHALL offer hide, block and report instead of leave or delete (CM-066, CM-080).

#### Scenario: Room panel by role
- **WHEN** the panel renders for an owner, a former creator, an admin, a member, or a DM
- **THEN** each sees exactly the actions of their role
- Tests: `RoomPanel.test.tsx#render_ownershipTransferred_ownerBadgeAndSettingsFollowRoleNotCreatedBy`, `RoomPanel.test.tsx#render_creatorWhoIsNoLongerOwner_getsNoSettingsEntry`, `RoomPanel.test.tsx#render_owner_canChangeRolesAndRemoveEveryoneButSelf`, `RoomPanel.test.tsx#render_admin_removesMembersOnlyAndCannotChangeRoles`, `RoomPanel.test.tsx#render_member_hasMessageAndLeaveOnly`, `RoomPanel.test.tsx#render_directMessage_offersHideBlockReportAndNoLeaveOrDelete`

#### Scenario: Room list item menu by role
- **WHEN** the list item menu opens for an owner, an admin creator, a member, or a DM
- **THEN** it offers leave and delete, leave only, leave only, or hide and never delete
- Tests: `ChatRoomListItem.test.tsx#menu_ownerByRole_offersLeaveAndDelete`, `ChatRoomListItem.test.tsx#menu_creatorWhoIsNowAdmin_offersLeaveButNoDelete`, `ChatRoomListItem.test.tsx#menu_member_offersLeaveOnly`, `ChatRoomListItem.test.tsx#menu_directMessageOwnedByCaller_offersHideAndNeverDelete`

### Requirement: AC-008-10 No dead controls
The UI SHALL have no dead controls (call or video buttons, "coming soon" text, `href="#"` links), no `alert()` or `window.confirm()`, and no fake settings. Confirmations SHALL use a dialog and results SHALL use toasts (CM-066, CM-086, CM-067).

#### Scenario: Source scan and dialogs
- **WHEN** app and component sources are scanned, settings are saved, or an owner deletes a room
- **THEN** no native dialogs, hash links, call controls or unsupported settings exist, and toasts and confirm dialogs are used
- Tests: `noNativeDialogs.test.ts#sources_appAndComponents_containNoAlertConfirmPromptOrHashLinks`, `noNativeDialogs.test.ts#sources_appAndComponents_containNoCallVideoControlsOrComingSoonCopy`, `RoomPanel.test.tsx#save_settings_usesToastAndNoNativeAlert`, `RoomPanel.test.tsx#delete_owner_asksInConfirmDialogWithoutPrompt`, `CreateRoomModal.test.tsx#render_detailsStep_showsNoUnsupportedSettings`

### Requirement: AC-008-11 Consistent UI
The UI SHALL use the design tokens from `globals.css` (no hard-coded `gray-*`/`blue-*` palette in app components), show real avatars with an initials fallback, group consecutive messages by sender, render SYSTEM messages centred, and auto-scroll only when the reader is at the bottom (otherwise show a "New messages" button). The layout SHALL work from 360 px width (verified by the smoke checklist, no automated test) (CM-063, CM-065, CM-067).

#### Scenario: Tokens, avatars and grouping
- **WHEN** components render
- **THEN** no raw palette classes are used, missing avatars show initials, same-sender messages within five minutes group, a different sender breaks the group, and SYSTEM rows are centred without a sender name
- Tests: `noRawPalette.test.ts#sources_appAndComponents_containNoGrayOrBlueTailwindClasses`, `UserAvatar.test.tsx#render_withoutAvatarUrl_showsInitials`, `MessageList.grouping.test.tsx#render_sameSenderWithinFiveMinutes_showsNameAndAvatarOnce`, `MessageList.grouping.test.tsx#render_differentSenderInBetween_breaksTheGroup`, `MessageList.grouping.test.tsx#render_systemMessage_rendersCenteredSystemRowWithoutSenderName`

#### Scenario: Scroll behaviour
- **WHEN** a message arrives while the reader is at the bottom, or scrolled up
- **THEN** the list scrolls to the bottom, or stays and shows a "New messages" button
- Tests: `MessageList.scroll.test.tsx#incomingMessage_readerAtBottom_scrollsToBottom`, `MessageList.scroll.test.tsx#incomingMessage_readerScrolledUp_doesNotScrollAndShowsNewMessagesButton`

### Requirement: AC-008-13 Idempotent send
A message send SHALL be idempotent per `(roomId, senderId, clientMessageId)`: the server stores `clientMessageId`, a retry with the same id returns the stored message instead of a second one, and history responses include `clientMessageId` so the client merges a resynced message with its pending copy. A user Resend SHALL reuse the failed message's id. A broadcast failure after a successful save SHALL be logged and SHALL NOT send `INTERNAL_ERROR` to the sender (CM-068, CM-067).

#### Scenario: Duplicate client id
- **WHEN** the same `clientMessageId` is sent twice, including concurrently
- **THEN** exactly one message is stored and the response contract preserves the JSON properties
- Tests: `MessageServiceTest#sendMessage_sameClientMessageIdTwice_storesOnlyOneMessage`, `MessageRepositoryIT#save_concurrentDuplicateClientMessageId_storesExactlyOneRow`, `ResponseContractTest#responseFactories_records_preserveJsonPropertiesAndTimestamps`

#### Scenario: Lost confirmation and resend
- **WHEN** the echo is lost and the client resyncs, or the user resends a timed-out message
- **THEN** the server copy confirms the pending message and is shown once
- Tests: `messageUtils.resync.test.ts#matchResyncedPending_sameClientMessageIdAfterLongDisconnect_confirmsPending`, `messageUtils.resync.test.ts#mergeResyncedMessages_lostConfirmation_showsServerCopyOnce`, `useRoomMessage.test.ts#resync_lostEchoMoreThanTheMatchWindowAgo_showsStoredMessageOnce`, `useRoomMessage.test.ts#resend_afterTimedOutSend_reusesClientIdAndStoredCopyConfirmsIt`

#### Scenario: Broadcast fails after save
- **WHEN** the broadcast throws after the message was saved
- **THEN** no `INTERNAL_ERROR` reaches the sender and a warning with ids only is logged
- Tests: `ChatWebSocketControllerTest#sendMessage_broadcastThrowsAfterSave_doesNotSendInternalErrorToSender`, `ChatWebSocketControllerTest#sendMessage_broadcastThrowsAfterSave_logsWarningWithIdsOnly`

### Requirement: AC-008-14 ws-token rejection
When `POST /api/v1/auth/ws-token` answers 401, the client SHALL stop reconnecting and go to `/login`; network errors SHALL keep the capped backoff, with jitter (CM-068, CM-067).

#### Scenario: Token rejected or network error
- **WHEN** the ws-token call returns 401, or fails with a network error
- **THEN** the client stops and redirects to login, or retries after half to all of the capped delay without redirecting
- Tests: `stompSession.test.ts#stops retrying and reports unauthorized when the ws-token is rejected with 401`, `StompProvider.unauthorized.test.tsx#wsToken401_redirectsToLoginExpiredAndStopsTheSocket`, `StompProvider.unauthorized.test.tsx#wsTokenNetworkError_doesNotRedirect`, `apiClient.test.ts#redirects an expired session to login`, `stompSession.test.ts#waits between half and all of the capped delay after a network error (jitter)`, `stompSession.test.ts#never waits longer than the capped delay (jitter upper bound)`

### Requirement: AC-008-15 Session-scoped private errors
Private errors on `/user/queue/errors` SHALL reach only the STOMP session that sent the frame, while `/user/queue/events` SHALL stay delivered to every session of the user (CM-068).

#### Scenario: Two sessions of one user
- **WHEN** one of two sessions of a user sends a failing frame
- **THEN** only that session receives the error, while activity events reach both
- Tests: `StompMessagingIT#sendMessage_twoSessionsOfOneUser_privateErrorReachesOnlySendingSession`, `ChatWebSocketControllerAuthTest#sendMessage_processingFailure_sendsErrorOnlyToPrincipal`, `ChatWebSocketControllerAuthTest#sendMessage_saveFailure_sendsPrivateErrorWithoutBroadcast`, `UserEventsIT#sendMessage_unopenedRoom_deliversActivityToAllMemberSessionsButNotNonMember`

### Requirement: AC-008-16 CONNECT while Redis is down
A CONNECT while Redis is unavailable SHALL be rejected with an ERROR frame that does not contain the token. In-order processing of one session's inbound frames is a v0 known gap, deferred to v1 (owner decision 2026-10-16, WS-A14). Status: test planned (CM-068, WS-A09/A14).

#### Scenario: Redis down at CONNECT
- **WHEN** a client connects while Redis is unavailable
- **THEN** it receives an ERROR frame without the token

### Requirement: Room list edge cases
The client SHALL handle these events: a user removed while viewing a room sees "You are no longer a member" with input disabled and the room leaves the list; an event for a room not yet in the list makes the client fetch `GET /rooms/{id}` once and insert it; after a reconnect the client refetches `GET /rooms`, because events are not replayed.

#### Scenario: Event for an unknown room
- **WHEN** an event arrives for a room not in the list
- **THEN** the client fetches that room once and inserts it

#### Scenario: Owner leave confirmation
- **WHEN** the owner leaves a room
- **THEN** the confirm dialog names the next owner, ownership moves automatically, and a sole member's room is deleted

### Requirement: Room list query budget
`GET /rooms` SHALL stay a bounded number of queries plus one unread count per room, indexed by `{chatRoomId, createdAt, _id}`. `lastActivityAt` and `lastMessage` are updated with an atomic `$set` after the message insert, with no multi-document transaction (ADR-0005 style). Logs SHALL NOT contain the preview or message content. A message in a large room (1000 members) sends one `ROOM_ACTIVITY` per member, accepted for v0.

#### Scenario: Room list load
- **WHEN** a user with many rooms loads the list
- **THEN** the number of queries does not grow per room beyond one unread count

### Requirement: User events security
`/user/queue/events` SHALL deliver only to the principal, and events SHALL carry only data the user may already read. The message preview SHALL go only to current members. Member removal SHALL check the actor's role server-side. New destinations and endpoints SHALL be added to `docs/design/websocket-protocol.md`, the interceptor allowlist and OpenAPI.

#### Scenario: Preview audience
- **WHEN** a message preview is published
- **THEN** only current members of the room receive it
