# chat-rooms Specification

## Purpose
Users create group rooms, see their rooms, discover and join public rooms, invite people into private rooms, and the owner manages or deletes the room. Membership stays consistent under concurrent requests.
Converted 1:1 from `docs/specs/SPEC-002-chat-rooms.md` (Approved; amended by SPEC-009, see its section 10). Related: ADR-0005, ADR-0006, `docs/design/data-model.md`, `docs/design/error-handling.md`. Routes live under `/api/v1/rooms/...` (CM-042).
Out of scope: manual ownership transfer, bans and moderation tools (v1+).
Superseded by the legacy amendment (section 10): AC-002-5 (direct add and role rules) moved to AC-009-1..5 and AC-009-23 in `membership-consent-safety`; direct add (`POST /rooms/{roomId}/members`) is removed. DM rooms are hidden, not deleted (AC-009-21, AC-009-22). Member removal is specified in `core-chat-loop` AC-008-6 (CM-062); a removed PUBLIC member may rejoin at once in v0 (rejoin cooldown AC-009-26 is v1).
Where the legacy amendment section supersedes AC text (AC-002-6, AC-002-7), the requirement below applies the amendment and names the amending AC.

## Requirements

### Requirement: AC-002-1 Create a room
Creating a room SHALL validate `name` at 1-100 characters (Unicode letters, digits, spaces, `._-`), `description` at most 500 characters and `maxMembers` 2-1000, and the creator SHALL become `OWNER`. Invalid input SHALL return 400 with field errors. Status: implemented (CM-007, CM-025).

#### Scenario: Invalid input
- **WHEN** the name has 101 characters or forbidden characters, or `maxMembers` is 1
- **THEN** the response is 400 with field errors
- Tests: `ChatRoomControllerValidationTest#createRoom_nameOf101Characters_returnsBadRequest`, `ChatRoomControllerValidationTest#createRoom_nameWithForbiddenCharacters_returnsBadRequest`, `ChatRoomControllerValidationTest#createRoom_oneMaxUser_returnsBadRequest`

#### Scenario: Valid public room
- **WHEN** a user creates a valid public room
- **THEN** the response is 201 with the room
- Test: `ChatRoomControllerWebMvcTest#createRoom_validPublicRoom_returns201WithRoom`

### Requirement: AC-002-2 List my rooms
`GET /rooms` SHALL return only active rooms the caller is a member of.

#### Scenario: Caller lists rooms
- **WHEN** an authenticated user lists rooms
- **THEN** only the caller's active rooms are returned
- Tests: `ChatRoomControllerWebMvcTest#listRooms_authenticated_returnsCallerRooms`, `ChatRoomServiceTest#getList_returnsUserRooms`

### Requirement: AC-002-3 Discover public rooms
`GET /api/v1/rooms/discover?query=&page=&size=` SHALL return paged PUBLIC rooms the caller has not joined; regex characters in the query match literally. Status: implemented (CM-048).

#### Scenario: Discover excludes joined, private, direct and deleted rooms
- **WHEN** an authenticated user discovers rooms
- **THEN** only public, active, not-yet-joined rooms are returned, with paging clamped
- Tests: `ChatRoomControllerWebMvcTest#discoverRooms_authenticated_returnsPublicRoomsPage`, `ChatRoomServiceTest#discoverRooms_excludesJoinedPrivateDirectAndDeletedRooms`, `ChatRoomServiceTest#discoverRooms_oversizedOrInvalidPaging_clampsPageAndSize`, `ChatRoomRepositoryIT#findDiscoverable_regexCharactersInQuery_matchedLiterally`; frontend `discoverRoomsStore.test.ts`, `DiscoverRoomsDialog.test.tsx`

#### Scenario: Unauthenticated discover
- **WHEN** an unauthenticated client calls discover
- **THEN** the response is 401
- Test: `ChatRoomControllerWebMvcTest#discoverRooms_unauthenticated_returns401`

### Requirement: AC-002-4 Join a public room
Joining a PUBLIC room with free seats SHALL succeed with 204 No Content; a full room SHALL return 409 `ROOM_FULL`; an existing member SHALL get 409 `ALREADY_PARTICIPANT`; PRIVATE and DM rooms SHALL return 403.

#### Scenario: Join rejections
- **WHEN** a user joins a full room, a room they are already in, a private room, or a DM room
- **THEN** the response is 409, 409, 403 and 403 respectively
- Tests: `ChatRoomControllerWebMvcTest#joinRoom_fullRoom_returns409Problem`, `ChatRoomControllerWebMvcTest#joinRoom_alreadyMember_returns409Problem`, `ChatRoomControllerAuthorizationTest#joinRoom_privateRoom_returnsForbidden`, `ChatRoomControllerAuthorizationTest#joinRoom_directMessageRoom_returnsForbidden`

### Requirement: AC-002-6 Edit and delete a room
Only the OWNER SHALL edit or delete the room. Deletion SHALL be soft, SHALL broadcast a room-deleted event, and members SHALL lose access. Amended by AC-009-24: "the OWNER" is the participant whose `role = OWNER`, not `createdBy`. Status: implemented (CM-028, CM-058).

#### Scenario: Non-owner delete
- **WHEN** a non-owner deletes the room
- **THEN** the response is 403 ProblemDetail
- Test: `ChatRoomControllerWebMvcTest#deleteRoom_nonCreator_returns403Problem`

#### Scenario: Owner delete
- **WHEN** the owner deletes the room
- **THEN** it is soft-deleted, hidden, closed to joins, and subscribed members receive a deleted event and then nothing
- Tests: `ChatRoomServiceTest#deleteChatRoomById_creator_softDeletesCleansUpAndBroadcasts`, `RoomMembershipIT#softDelete_activeRoom_hidesRoomAndBlocksJoins`, `SubscriptionRevocationIT#deleteRoom_subscribedMembers_receiveDeletedEventThenNothing`

### Requirement: AC-002-7 Leave a room
A member who leaves SHALL lose subscribe and history access immediately. Amended by AC-009-24 and AC-009-25: the owner may leave; the role moves to the earliest-joined ADMIN, else the earliest-joined MEMBER; a sole owner leaving soft-deletes the room. Status: implemented (CM-058, CM-076).

#### Scenario: Owner leaves
- **WHEN** the owner leaves a room that has an admin, or is the only member
- **THEN** ownership moves to the earliest admin before the owner row is removed, or the room is soft-deleted and members are notified
- Tests: `ChatRoomServiceTest#leaveChatRoomById_owner_transfersOwnershipToEarliestAdminBeforeRemovingOwnerRow`, `ChatRoomServiceTest#leaveChatRoomById_soleOwner_softDeletesRoomAndNotifiesMembers`

#### Scenario: Member leaves
- **WHEN** a member leaves
- **THEN** the response is 200, the member stops receiving room and typing frames, and other members and other subscriptions keep working
- Tests: `ChatRoomControllerWebMvcTest#leaveRoom_member_returns200`, `SubscriptionRevocationIT#leaveRoom_subscribedMember_stopsReceivingRoomAndTypingFrames`, `SubscriptionRevocationIT#leaveRoom_otherMembers_keepReceivingFrames`, `SubscriptionRevocationIT#leaveRoom_otherSubscriptions_keepWorking`

### Requirement: AC-002-8 Atomic membership
Membership changes SHALL be atomic: under concurrency the member count SHALL never exceed `maxMembers` and no duplicate rows SHALL exist. Status: implemented (CM-028, ADR-0005).

#### Scenario: Concurrent joins
- **WHEN** twenty users join a room with capacity ten at the same time, or one user joins twice concurrently
- **THEN** exactly ten joins succeed, and the same user is stored once
- Tests: `RoomMembershipIT#addParticipant_twentyConcurrentJoinsWithCapacityTen_exactlyTenSucceed`, `RoomMembershipIT#addParticipant_sameUserJoiningConcurrently_storesOneMembership`, `ParticipantRepositoryIT#save_duplicateRoomAndUser_rejectedByUniqueIndex`

### Requirement: Room edge cases and authorization
Room access SHALL be checked server-side for REST and STOMP, with the caller taken from the session principal; room-type rules (join, add, update, leave) live in the room type policies (CM-041). REST requests are rate limited per `rate-limiting`.

#### Scenario: Capacity below member count
- **WHEN** an update sets `maxMembers` below the current member count
- **THEN** it is rejected with 400 and the counter is unchanged
- Test: `RoomMembershipIT#updateEditableFields_capacityBelowMembers_isRejectedAndKeepsCounter`

#### Scenario: Unknown room or non-member
- **WHEN** a caller asks for an unknown room, or a room they are not a member of
- **THEN** the response is 404 in both cases, so the room is not revealed
- Test: `ChatRoomControllerWebMvcTest#getRoom_nonMember_returns404Problem`

#### Scenario: Join racing a delete
- **WHEN** a join races a room delete
- **THEN** membership in the deleted room grants nothing (403, active-room guard)
