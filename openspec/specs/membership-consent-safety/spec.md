# membership-consent-safety Specification

## Purpose
Nobody joins a private room or a direct conversation without consenting, a user can stop unwanted contact, a DM can be hidden per user, and a room never gets stuck without an owner.
Converted 1:1 from `docs/specs/SPEC-009-membership-consent-and-safety.md` (Approved 2026-10-12; v0 scope reduced by decisions D-01..D-06 in `docs/plan/MVP_V0_PLAN.md`). Related: ADR-0005, ADR-0006, `docs/design/data-model.md`, `docs/design/websocket-protocol.md`. This spec amends `chat-rooms`, `direct-messages`, `user-search`, `rate-limiting` and `core-chat-loop`; those specs carry the amendments in their own text.
Out of scope (v1+, `docs/plan/V1_BACKLOG.md`): join requests and invite links (AC-009-6..8, D-02; the `JOIN_REQUEST` kind and `REJECTED` status stay reserved); rejoin cooldown (AC-009-26) and room mute (AC-009-27) (D-03; `participants.isMuted` stays unused); moderation console, bans and report review; manual ownership transfer; privacy settings; mentions, group DMs, account deletion and data export.
Decisions: invitation lifetime 7 days, DM request 14 days, DM decline cooldown 30 days (D-05); accepting a DM request by explicit accept, reply, or the recipient creating the same DM (D-04); a blocked DM is read-only both ways with history kept (D-05); reports are stored only (D-05).

## Requirements

### Requirement: AC-009-1 Invite into a private room
An OWNER or ADMIN SHALL invite an existing user by `userId` with `POST /api/v1/rooms/{roomId}/invitations`, creating a `membership_requests` row (`kind=INVITE`, `status=PENDING`, `expiresAt` = now + 7 days) and sending `INVITATION_RECEIVED` to the invitee (CM-070). Invalid invitations SHALL be rejected as listed in the scenarios.

#### Scenario: Invitation rejections
- **WHEN** the target is already a member, already has a PENDING invitation, or the room is full
- **THEN** the response is 409 `ALREADY_PARTICIPANT`, 409 `DUPLICATE_RESOURCE`, or 409 `ROOM_FULL`
- **WHEN** the room is PUBLIC, the caller is not a member of the room, or the caller is a MEMBER
- **THEN** the response is 400 `INVALID_ARGUMENT` (public rooms are joined through Discover), 404, or 403

#### Scenario: Member or public room invite
- **WHEN** a MEMBER invites, or anyone invites into a PUBLIC room
- **THEN** the member gets 403 without an insert, and the public room returns 400
- Tests: `InvitationServiceTest#invite_memberCaller_throwsForbiddenWithoutInsert`, `InvitationControllerWebMvcTest#invite_publicRoom_returns400Problem`

### Requirement: AC-009-2 Accept an invitation
`POST /api/v1/invitations/{id}/accept` SHALL be allowed only for the invitee (others get 404). The transition `PENDING -> ACCEPTED` is one conditional update (status PENDING and `expiresAt > now`), then the seat is reserved and the member row created as MEMBER, as in ADR-0005. Accepting twice SHALL NOT add two rows. On success the invitee gets `ROOM_ADDED` and a SYSTEM message "X joined" is posted.

#### Scenario: Seat reservation fails
- **WHEN** the seat reservation fails because the room is full or deleted
- **THEN** the invitation is set back to PENDING (compensation) and the call returns 409 `ROOM_FULL` or 404

#### Scenario: Full room on accept
- **WHEN** the invitee accepts while the room is full
- **THEN** the invitation is reopened and the call fails with `ROOM_FULL`
- Test: `InvitationServiceTest#accept_fullRoom_reopensInvitationAndThrowsRoomFull`

#### Scenario: Concurrent accepts
- **WHEN** twenty accepts of one invitation run at once
- **THEN** exactly one membership is created and the others get `INVITATION_NOT_PENDING`
- Test: `InvitationIT#accept_twentyConcurrentAcceptsOfOneInvitation_createOneMembership`

#### Scenario: Expired or deleted room
- **WHEN** the invitee accepts after expiry, or after the room was deleted
- **THEN** the response is 409 `INVITATION_NOT_PENDING`, or 404

### Requirement: AC-009-3 Decline, revoke and list invitations
`POST /api/v1/invitations/{id}/decline` (invitee) SHALL set `DECLINED`, and `DELETE /api/v1/invitations/{id}` (inviter, OWNER or ADMIN of the room) SHALL set `REVOKED`; a revoked or declined invitation SHALL NOT be acceptable. The caller's and the room's PENDING invitations SHALL be listable.

#### Scenario: List invitations
- **WHEN** a user calls `GET /api/v1/invitations`, or an OWNER/ADMIN calls `GET /api/v1/rooms/{roomId}/invitations`
- **THEN** the caller's PENDING, unexpired invitations are returned as `{id, room{id, name, memberCount}, inviter{id, name, avatarUrl}, createdAt, expiresAt}`, or the room's PENDING invitations

#### Scenario: Revoke and decline
- **WHEN** the inviter revokes, or the invitee declines
- **THEN** the invitation is `REVOKED` with both notified, or `DECLINED` and no longer acceptable
- Tests: `InvitationServiceTest#revoke_inviter_setsRevokedAndNotifiesBoth`, `InvitationIT#decline_pendingInvitation_storesDeclinedAndBlocksAccept`

### Requirement: AC-009-4 Blocks stop invitations
If a block exists between invitee and inviter in either direction, the invitation SHALL be rejected with 403 "Cannot invite this user", and accepting an invitation whose inviter is blocked SHALL return the same 403.

#### Scenario: Block either way
- **WHEN** an invite or accept happens between users with a block in either direction
- **THEN** it fails with "Cannot invite this user", with no insert, event or decision
- Tests: `InvitationServiceTest#invite_blockEitherWay_throwsCannotInviteWithoutInsertOrEvent`, `InvitationServiceTest#accept_inviterBlockedEitherWay_throwsSameCannotInviteWithoutDecision`

### Requirement: AC-009-5 Direct add removed
`POST /api/v1/rooms/{roomId}/members` (direct add) SHALL NOT exist; the frontend uses invitations (CM-066).

#### Scenario: Direct add attempt
- **WHEN** a client calls the direct add endpoint
- **THEN** the response is 405 and no member is added
- Test: `ChatRoomControllerWebMvcTest#addParticipant_directAddRemoved_returns405WithoutAddingMember`

### Requirement: AC-009-9 DM request creation
`POST /api/v1/rooms` with `roomType=DIRECT_MESSAGE` SHALL create the room in state `REQUESTED`, with only the sender's participant row and `memberKey` set, returning 201 with `state: REQUESTED` (CM-072). Repeat, reverse and cooldown cases SHALL behave as in the scenarios.

#### Scenario: Repeat, reverse and cooldown
- **WHEN** the same sender requests the same pair again, whatever the room state
- **THEN** the existing room is returned with 200 without deciding
- **WHEN** the caller is the pending recipient (B creates a DM with A while A's request to B is pending)
- **THEN** the request is accepted as in AC-009-12 and the ACTIVE room is returned with 200
- **WHEN** a decline cooldown exists for the pair
- **THEN** creation returns 403 "Cannot message this user" (same response as a block)
- Tests: `DirectMessageRequestServiceTest#resolveRequested_sameSenderAgain_returnsTheRequestedRoomWithoutDeciding`, `DirectMessageRequestServiceTest#resolveRequested_recipientCreatesSamePair_acceptsAndReturnsActiveRoom`, `DirectMessageRequestServiceTest#checkCanRequest_declineCooldownForPair_throwsCannotMessageThisUser`

#### Scenario: New pair
- **WHEN** a user requests a DM with a new counterpart
- **THEN** a requested room with only the sender and a pending request is stored
- Test: `DmRequestIT#createRoom_newPair_storesRequestedRoomWithSenderOnlyAndPendingRequest`

### Requirement: AC-009-10 One message while requested
While `REQUESTED`, the sender SHALL send at most one message (`REQUEST_MESSAGE_LIMIT=1`); a second message SHALL return STOMP error `DM_REQUEST_PENDING` on `/user/queue/errors`. The message is stored normally and is the request preview.

#### Scenario: Second message while requested
- **WHEN** the sender sends a second message, including concurrently
- **THEN** it fails with `DM_REQUEST_PENDING`, exactly one request message is stored, and a recipient reply activates the DM
- Tests: `MessageServiceTest#sendMessage_senderSecondMessageInRequestedRoom_throwsDmRequestPendingWithoutSaving`, `DmRequestIT#sendMessage_senderSendsConcurrentlyWhileRequested_storesExactlyOneRequestMessage`, `StompMessagingIT#sendMessage_requestedDm_secondSenderMessageGetsDmRequestPendingAndRecipientReplyActivates`

### Requirement: AC-009-11 Recipient sees requests
The recipient SHALL receive `DM_REQUEST_RECEIVED` on `/user/queue/events` and SHALL see pending requests with `GET /api/v1/dm-requests` (`{roomId, sender{id, name, avatarUrl}, preview, createdAt, expiresAt}`, newest first). Requests between users with a block in either direction SHALL NOT be listed or announced. The sender's `GET /rooms` SHALL include the REQUESTED room with `state: REQUESTED`; the recipient's SHALL NOT.

#### Scenario: Request listing
- **WHEN** a request is opened and the recipient lists pending requests
- **THEN** it is stored for fourteen days, the recipient is notified and sees sender and preview, expired rows are expired, and blocked senders are hidden
- Tests: `ChatRoomServiceTest#getList_requestedDm_includedForSenderWithStateAndExcludedForRecipient`, `DirectMessageRequestServiceTest#listPending_recipient_mapsSenderAndPreviewAndExpiresPastRows`, `DirectMessageRequestServiceTest#open_newRequestedRoom_storesPendingRequestForFourteenDaysAndNotifiesRecipient`, `DirectMessageRequestServiceTest#listPending_requestFromUserBlockedEitherWay_isHidden`, `DirectMessageRequestServiceTest#previewChanged_blockEitherWay_sendsNoDmRequestReceived`

### Requirement: AC-009-12 Accept or decline a DM request
The request SHALL become `ACTIVE` when the recipient calls `POST /api/v1/rooms/{roomId}/dm-request/accept` or replies with a message (`/app/chat.sendMessage` from the recipient is allowed for a REQUESTED room addressed to them). Accepting adds the recipient's participant row (MEMBER) with the same conditional-transition-then-insert path as AC-009-2. Declining (`POST .../dm-request/decline`) SHALL close the request with a 30-day cooldown for the pair.

#### Scenario: Events and effects
- **WHEN** the recipient accepts
- **THEN** the recipient gets `ROOM_ADDED` and the sender gets `ROOM_UPDATED` with `state: ACTIVE`
- **WHEN** the recipient declines
- **THEN** the room is soft-deleted, `memberKey` is cleared, a `DM_REQUEST` cooldown row is written for the pair (30 days), and the sender gets `ROOM_REMOVED {reason: DECLINED}`

#### Scenario: Accept, decline and reply
- **WHEN** the recipient accepts, declines, or replies
- **THEN** the request is decided before the member row is added and both are notified; or the cooldown is set, the room soft-deleted and the sender notified; or the request is accepted before the reply is saved
- Tests: `DirectMessageRequestServiceTest#accept_recipient_decidesThenAddsMemberThenActivatesAndNotifiesBoth`, `DirectMessageRequestServiceTest#decline_recipient_setsCooldownSoftDeletesRoomAndNotifiesSender`, `MessageServiceTest#sendMessage_recipientRepliesToRequest_acceptsThenSavesMessage`

#### Scenario: Concurrent accept and decline
- **WHEN** accept and decline run concurrently on one request
- **THEN** exactly one wins and the state stays consistent
- Test: `DmRequestIT#acceptAndDecline_concurrentlyOnOneRequest_exactlyOneWinsWithConsistentState`

### Requirement: AC-009-13 DM request expiry
A request with no answer within 14 days SHALL be `EXPIRED`: the room is soft-deleted, `memberKey` is cleared, the sender gets `ROOM_REMOVED {reason: EXPIRED}`, and the pair has no cooldown. Expiry SHALL be checked on access (list, accept, send) and by an hourly, batched, idempotent job.

#### Scenario: Expired request
- **WHEN** the recipient accepts an expired request, or the hourly job runs
- **THEN** the request expires, the room closes, the sender is notified, the accept gets 404, and fresh requests are kept
- Tests: `DirectMessageRequestServiceTest#accept_expiredRequest_expiresClosesRoomNotifiesSenderAndThrowsNotFound`, `DmRequestIT#expiryJob_pastRequest_expiresSoftDeletesRoomWithoutCooldownAndKeepsFreshOnes`

### Requirement: AC-009-14 Daily DM request limit
A user SHALL create at most 20 new DM requests per day (AC-009-29); returning an existing DM SHALL NOT count (CM-078, CM-079).

#### Scenario: Limit and existing DM
- **WHEN** a user reaches the daily limit, or opens an existing DM
- **THEN** the 21st request fails with 429 and `Retry-After` and the client toasts the server reason, while the existing DM returns 200 without consuming the limit
- Tests: `RateLimitingServiceTest#checkDailyAction_exactlyAtDailyLimit_allows`, `RateLimitingServiceTest#checkDailyAction_twentyFirstDmRequest_throwsRateLimitExceededWithRetryAfter`, `DirectMessageRequestServiceTest#checkCanRequest_dailyDmRequestLimitReached_throwsRateLimitExceeded`, `DirectMessageRequestServiceTest#resolveRequested_sameSenderAgain_doesNotConsumeDailyDmRequestLimit`, `ChatRoomControllerWebMvcTest#createRoom_existingDirectMessage_returns200WithExistingRoom`, `GlobalExceptionHandlerTest#getRoom_dailyLimitReached_returns429ProblemWithRetryAfter`, `chatRoomsStore.test.ts#createRoom_declineCooldownOrBlock_toastsTheServerReason`

### Requirement: AC-009-15 Block and unblock
`PUT /api/v1/users/{userId}/block` and `DELETE /api/v1/users/{userId}/block` SHALL be idempotent (204), and `GET /api/v1/users/me/blocks` SHALL return `{id, name, avatarUrl, blockedAt}`; all act on the caller's own blocks only. Blocking yourself SHALL return 400 and an unknown user 404 (CM-073).

#### Scenario: Idempotent block and unblock
- **WHEN** a user blocks or unblocks twice
- **THEN** both calls return 204, the caller is the blocker, and no second row is stored
- Tests: `UserApiControllerTest#blockUser_twice_returns204BothTimesWithCallerAsBlocker`, `UserApiControllerTest#unblockUser_twice_returns204BothTimes`, `BlockServiceTest#block_alreadyBlocked_succeedsWithoutSecondRow`, `BlockServiceTest#unblock_noBlock_succeeds`

#### Scenario: Self or unknown target
- **WHEN** a user blocks themselves, or an unknown user
- **THEN** the response is 400 without a lookup, or 404 without an insert
- Tests: `UserApiControllerTest#blockUser_self_returns400`, `UserApiControllerTest#blockUser_unknownUser_returns404`, `BlockServiceTest#block_self_throwsInvalidArgumentWithoutLookup`, `BlockServiceTest#block_unknownUser_throwsUserNotFoundWithoutInsert`

### Requirement: AC-009-16 Effects of a block
While a block exists in either direction, the two users SHALL NOT create a DM request, accept each other's invitation or DM request, invite each other, or exchange messages in a DM. Public and group rooms SHALL NOT be affected. The block check on send is one indexed lookup, for DM rooms only.

#### Scenario: Blocked actions
- **WHEN** blocked users try to request, accept, reply or send in a DM
- **THEN** each is refused without deciding or saving, while group room sends skip the block check
- Tests: `BlockServiceTest#isBlockedEitherWay_blockInEitherDirection_returnsTrueForBothArgumentOrders`, `DirectMessageRequestServiceTest#checkCanRequest_blockEitherWay_throwsSameCannotMessageTextBothDirections`, `DirectMessageRequestServiceTest#accept_blockEitherWay_throwsCannotMessageWithoutDeciding`, `DirectMessageRequestServiceTest#acceptByReply_blockEitherWay_throwsCannotMessageWithoutDeciding`, `MessageServiceTest#sendMessage_dmMemberBlockedEitherWay_throwsCannotMessageWithoutSaving`, `MessageServiceTest#sendMessage_groupRoom_doesNotCheckBlocks`

### Requirement: AC-009-17 Blocked users hidden from search
Blocked users SHALL be excluded from user search in both directions.

#### Scenario: Search with blocks
- **WHEN** a user searches while blocks exist in either direction
- **THEN** blocked users and the caller are excluded
- Tests: `UserRepositoryIT#findByNameContainingIgnoreCaseAndIdNotIn_blockedEitherWay_excludesBothDirections`, `UserServiceTest#searchUsers_blockedEitherWay_excludesBlockedUsersAndCaller`

### Requirement: AC-009-18 Indistinguishable refusal
Every blocked action SHALL return the same response, 403 "Cannot message this user" (or "Cannot invite this user"), so the blocked user cannot tell that they are blocked; on STOMP the error code SHALL be `FORBIDDEN_ACTION` with the same message.

#### Scenario: Blocked DM over STOMP
- **WHEN** either user sends in a blocked DM
- **THEN** both get `FORBIDDEN_ACTION`, history stays readable, messages never name the blocker, and unblocking restores sending
- Tests: `BlockServiceTest#genericMessages_blockedActions_doNotNameTheBlocker`, `InvitationServiceTest#accept_inviterBlockedEitherWay_throwsSameCannotInviteWithoutDecision`, `DirectMessageRequestServiceTest#checkCanRequest_blockEitherWay_throwsSameCannotMessageTextBothDirections`, `StompMessagingIT#sendMessage_blockedDm_bothGetForbiddenActionHistoryReadableAndUnblockRestores`

### Requirement: AC-009-19 Blocked DM is read-only
An existing DM SHALL become read-only in both directions while the block exists, with history readable. `GET /rooms` and `GET /rooms/{id}` SHALL return `blocked: true` for that DM to the blocker only. Unblocking SHALL restore sending without recreating the DM.

#### Scenario: Read-only and unblock
- **WHEN** a DM is blocked and later unblocked
- **THEN** history reads without a block check, only the blocker sees `blocked: true`, and after unblock a message is saved
- Tests: `StompMessagingIT#sendMessage_blockedDm_bothGetForbiddenActionHistoryReadableAndUnblockRestores`, `MessageServiceTest#getMessages_blockedDm_historyStaysReadableWithoutBlockCheck`, `MessageServiceTest#sendMessage_dmAfterUnblock_savesMessage`, `ChatRoomServiceTest#toResponses_dmBlockedByCaller_flagsBlockedForBlockerOnly`

### Requirement: AC-009-20 Report a user, message or room
`POST /api/v1/reports` with `{targetType: USER|MESSAGE|ROOM, targetId, reason: SPAM|HARASSMENT|INAPPROPRIATE|OTHER, note?}` SHALL store a report and return 202, with a note of at most 500 characters. The reporter SHALL be able to see the target (a MESSAGE or ROOM in a room they belong to, any existing USER); otherwise 404. The same reporter and target SHALL count once, and the reporter gets no status or notice (CM-074, CM-080, CM-067). Daily limit and logging rules are in the scenarios.

#### Scenario: Visible targets and repeats
- **WHEN** a user reports a visible user, message or room, or repeats a report
- **THEN** each returns 202 and a repeat is counted once
- Tests: `ReportControllerWebMvcTest#createReport_visibleUserTarget_returns202`, `ReportControllerWebMvcTest#createReport_visibleMessageTarget_returns202`, `ReportControllerWebMvcTest#createReport_visibleRoomTarget_returns202`, `ReportControllerWebMvcTest#createReport_repeatReport_returns202Again`, `ReportServiceTest#createReport_duplicateReport_countedOnceWithoutError`

#### Scenario: Invisible or unknown targets
- **WHEN** the target is a message or room the reporter is not in, or an unknown user
- **THEN** the response is 404
- Tests: `ReportControllerWebMvcTest#createReport_invisibleMessageTarget_returns404Problem`, `ReportControllerWebMvcTest#createReport_roomCallerIsNotIn_returns404Problem`, `ReportServiceTest#createReport_unknownUserTarget_throwsUserNotFound`, `ReportServiceTest#createReport_messageInRoomReporterIsNotIn_throwsRoomNotFound`

#### Scenario: Note length, logging and daily limit
- **WHEN** the note has 501 or 500 characters, a report with note is logged, or the daily limit is reached
- **THEN** 400 or 202 is returned, logs contain only ids and reason (never message content or note), and the eleventh report of the day is rejected (limit 10 per day per user)
- Tests: `ReportControllerWebMvcTest#createReport_noteOver500Characters_returns400Problem`, `ReportControllerWebMvcTest#createReport_noteAt500Characters_returns202`, `ReportControllerWebMvcTest#createReport_withNoteAndMessageContent_logsOnlyIdsAndReason`, `ReportDailyLimitBindingTest#createReport_defaultConfig_allowsTenPerDayAndRejectsTheEleventh`, `ReportDailyLimitBindingTest#createReport_overriddenLimit_bindsConfiguredValue`, `ReportDialog.test.tsx#note_over500Characters_showsErrorAndBlocksSubmit`, `ReportDialog.test.tsx#submit_ROOMTarget_postsTargetReasonAndNote`

### Requirement: AC-009-21 Hide a DM
`POST /api/v1/rooms/{roomId}/hide` (DM members only; group rooms 400) SHALL set `hiddenAt` on the caller's participant row; the room leaves that user's `GET /rooms` and the caller's other sessions get `ROOM_REMOVED {reason: HIDDEN}`. When a message is persisted after `hiddenAt`, `hiddenAt` SHALL be cleared for that member and the normal `ROOM_ACTIVITY` sent, so the room reappears. The other member SHALL NOT be affected (CM-075).

#### Scenario: Hide and reappear
- **WHEN** a member hides a DM and later a message arrives
- **THEN** the DM is hidden for the caller only with their sessions notified, and the new message clears `hiddenAt` before the activity event
- Tests: `ChatRoomServiceTest#hideRoom_directMessage_hidesForCallerOnlyAndNotifiesCallerSessions`, `ChatRoomServiceTest#getList_roomHiddenByCaller_excludedForCallerOnly`, `MessageServiceTest#sendMessage_persistedText_clearsEarlierHiddenAtBeforeActivity`

#### Scenario: Hide a group room
- **WHEN** a member hides a group room
- **THEN** the response is 400
- Test: `ChatRoomControllerWebMvcTest#hideRoom_groupRoom_returns400Problem`

### Requirement: AC-009-22 DM cannot be deleted
DELETE on a DM SHALL return 403 with the message "Use hide for direct messages"; soft delete is kept for group rooms only.

#### Scenario: Delete a DM
- **WHEN** a member deletes a DM
- **THEN** the response is 403 with "Use hide for direct messages"
- Tests: `ChatRoomControllerWebMvcTest#deleteRoom_directMessage_returns403UseHideProblem`, `ChatRoomServiceTest#deleteChatRoomById_directMessage_throwsForbiddenUseHide`

### Requirement: AC-009-23 Change a member's role
`PATCH /api/v1/rooms/{roomId}/members/{userId}/role` with `{role: ADMIN|MEMBER}` SHALL be for the OWNER only (others 403, non-members of the room 404). The owner SHALL NOT target self, and the OWNER role SHALL NOT be set here. A non-member target returns 404. A SYSTEM message is posted ("X is now an admin" / "X is now a member") and the target gets `ROOM_UPDATED` (CM-076).

#### Scenario: Role change rules
- **WHEN** the owner promotes a member, targets self, or targets the owner, or a non-member calls
- **THEN** the responses are 204, 403, 403 and 404
- Tests: `ChatRoomControllerAuthorizationTest#roleChange_ownerPromotesMemberToAdmin_returns204`, `ChatRoomControllerAuthorizationTest#roleChange_ownerTargetingSelf_returns403`, `ChatRoomControllerAuthorizationTest#roleChange_targetIsOwner_returns403`, `ChatRoomControllerAuthorizationTest#roleChange_nonMemberCaller_returns404`

### Requirement: AC-009-24 Owner leaves
When the owner calls `DELETE .../members/me`, the OWNER role SHALL move to the earliest-joined ADMIN, or else the earliest-joined MEMBER, with a conditional update, before the owner row is removed. A SYSTEM message is posted ("X is now the owner") and the new owner gets `ROOM_UPDATED`. If the owner is the only member, the room SHALL be soft-deleted. DMs keep "leave forbidden".

#### Scenario: Succession
- **WHEN** the owner leaves a room with admins and members, or is the only member
- **THEN** the earliest admin becomes owner before the owner row is removed, or the room is soft-deleted and members are notified
- Tests: `ParticipantServiceTest#findSuccessor_adminsAndMembers_picksEarliestJoinedAdmin`, `ChatRoomServiceTest#leaveChatRoomById_owner_transfersOwnershipToEarliestAdminBeforeRemovingOwnerRow`, `ChatRoomServiceTest#leaveChatRoomById_soleOwner_softDeletesRoomAndNotifiesMembers`

#### Scenario: Concurrent leaves
- **WHEN** the owner and admins leave concurrently
- **THEN** exactly one owner remains
- Test: `RoomOwnershipIT#leaveChatRoomById_ownerAndAdminsLeaveConcurrently_keepsExactlyOneOwner`

### Requirement: AC-009-25 Authorization by role
Room authorization (update, delete, role change, invitations, member removal) SHALL check `role = OWNER` or `ADMIN` from participants, not `createdBy`; `createdBy` is kept as history only.

#### Scenario: Role decides, not creator
- **WHEN** an admin promoted after creation updates the room, a creator without the owner role updates it, or an admin deletes it
- **THEN** the update succeeds, is refused, and the delete is refused
- Tests: `ChatRoomServiceTest#updateChatRoomById_adminPromotedAfterCreation_updatesRoom`, `ChatRoomServiceTest#updateChatRoomById_createdByWithoutOwnerRole_throwsUnauthorized`, `ChatRoomServiceTest#deleteChatRoomById_adminRole_throwsUnauthorized`

### Requirement: AC-009-28 Deleted users
A message or member whose user no longer exists SHALL show the label "Deleted user" and keep its messages, in history, `ROOM_ACTIVITY.senderName`, the member list and `counterpart`; the client SHALL render it with a neutral avatar and no "Message" action (CM-077).

#### Scenario: Missing user
- **WHEN** a sender, counterpart or member no longer exists
- **THEN** each is labelled "Deleted user" and rendered with a neutral avatar and no action
- Tests: `MessageServiceTest#getMessages_missingSender_labelsDeletedUser`, `MessageServiceTest#sendMessage_namelessSender_labelsRoomActivityDeletedUser`, `ChatRoomServiceTest#toResponses_directRoomWithMissingUser_showsDeletedUserCounterpart`, `ParticipantServiceTest#getMembers_missingUser_listsDeletedUser`, `MessageList.grouping.test.tsx#render_deletedUserSender_showsNeutralAvatarAndNoAction`, `RoomPanel.test.tsx#render_memberWithoutName_showsDeletedUserWithNeutralAvatar`

### Requirement: AC-009-29 Daily action limits
Per user per day (defaults): room creation 20, invitations 50, DM requests 20, reports 10. Exceeding SHALL return 429 `RATE_LIMITED` with `Retry-After` (CM-078; mechanism in `rate-limiting` AC-007-6).

#### Scenario: Limits per action
- **WHEN** a user exceeds the daily limit for rooms, invitations, DM requests or reports
- **THEN** the action fails with a rate-limit error and nothing is saved
- Tests: `DirectMessageRequestServiceTest#checkCanRequest_dailyDmRequestLimitReached_throwsRateLimitExceeded`, `DirectMessageRequestServiceTest#resolveRequested_sameSenderAgain_doesNotConsumeDailyDmRequestLimit`, `ChatRoomServiceTest#createRoom_dailyRoomLimitReached_throwsRateLimitWithoutSaving`, `InvitationServiceTest#invite_dailyInvitationLimitReached_throwsRateLimitWithoutInsert`, `ReportServiceTest#createReport_dailyReportLimitReached_throwsRateLimitWithoutSaving`, `RateLimitingServiceTest#checkDailyAction_twentyFirstDmRequest_throwsRateLimitExceededWithRetryAfter`

### Requirement: Consent and safety security
Every action SHALL be decided on the server from the principal. Invitations and DM requests SHALL expose only the caller's own rows, and a room's rows only to its OWNER and ADMIN. Block checks SHALL run on the server for every DM send and every create, invite or accept. Refusals SHALL NOT reveal which rule failed beyond the stated message. Reports SHALL be visible to nobody in v0. Logs SHALL NOT contain message content, previews or report notes.

#### Scenario: Block while a request is pending
- **WHEN** a block is created while a DM request is pending
- **THEN** the request is hidden from the recipient's list and sends are refused with 403

### Requirement: Consent and safety storage
Storage SHALL use the collections `membership_requests`, `user_blocks` and `reports` (`room_removals` is v1), with indexes listed in `docs/design/data-model.md`. Each new endpoint and event type SHALL be added to `docs/design/websocket-protocol.md` and the OpenAPI spec.

#### Scenario: Pending invitation uniqueness
- **WHEN** a second PENDING invitation for the same room and user is inserted
- **THEN** it is rejected with 409 `DUPLICATE_RESOURCE`
