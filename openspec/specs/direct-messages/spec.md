# direct-messages Specification

## Purpose
Two users chat privately in a room that has exactly those two members, shows the other person's name, and exists only once per pair.
Converted 1:1 from `docs/specs/SPEC-003-direct-messages.md` (Approved 2026-10-12; revised by SPEC-009, see its section 10). Related: ADR-0005, ADR-0006, `docs/design/data-model.md`.
Out of scope: group DMs (v1+).
Superseded by the legacy revision (section 10): AC-003-1 (a DM is active on creation) moved to AC-009-9 (created in state `REQUESTED` with one participant row, the sender); the delete part of AC-003-3 moved to AC-009-21 and AC-009-22 (a member hides a DM; DELETE returns 403). The request flow (AC-009-10..14) and blocking (AC-009-15..19) live in `membership-consent-safety`.

## Requirements

### Requirement: AC-003-1 Create a DM
Creating a DM SHALL require a valid `participantId` other than oneself, and the room SHALL have no name; the UI shows the other person's name. Per AC-009-9 the room starts in state `REQUESTED` with only the sender as participant.

#### Scenario: Create a DM request
- **WHEN** a user creates a DM with another user
- **THEN** a room is created with only the sender as participant and a request is opened
- Tests: `ChatRoomServiceTest#createRoom_directRoom_createsRequestedRoomWithOnlySenderAndOpensRequest`, `ChatRoomControllerValidationTest#createRoom_directMessageWithParticipantAndNoName_returnsCreated`, `ChatRoomControllerValidationTest#createRoom_directMessageWithoutParticipant_returnsBadRequest`

### Requirement: AC-003-2 One DM per pair
There SHALL be only one DM per pair of users: creating it again SHALL return the existing room (200), and a concurrent duplicate SHALL return the winner. The sorted-pair `memberKey` is unique and covers states `REQUESTED` and `ACTIVE` (CM-049).

#### Scenario: Existing pair
- **WHEN** a user creates a DM with someone they already have one with, in either order
- **THEN** the existing room is returned
- Test: `ChatRoomServiceTest#findExistingDirectRoom_activePair_returnsThatRoomWithOrderIndependentKey`

#### Scenario: Concurrent duplicate
- **WHEN** two creations for the same pair race
- **THEN** both get the room that won, and a second active room for the pair is rejected by the unique member key
- Tests: `ChatRoomServiceTest#createRoom_concurrentDuplicateDirectRoom_returnsTheRoomThatWon`, `RoomMembershipIT#save_secondActiveDirectRoomForSamePair_isRejectedByUniqueMemberKey`

### Requirement: AC-003-3 A DM cannot be changed
A DM SHALL NOT be joinable (403), extended with members (403), given another `maxMembers` (400), or left (403); the direct room policy rejects these (CM-041).

#### Scenario: Forbidden DM operations
- **WHEN** a user joins, adds a participant to, changes `maxMembers` of, or leaves a DM
- **THEN** each is rejected by the direct room policy
- Tests: `ChatRoomControllerAuthorizationTest#joinRoom_directMessageRoom_returnsForbidden`, `ChatRoomControllerAuthorizationTest#addParticipant_directRoom_returnsMethodNotAllowed`, `ChatRoomServiceTest#leaveChatRoomById_directMessage_throwsException`, `ChatRoomServiceTest#updateChatRoomById_directMessageInvalidUpdate_throwsException`

### Requirement: AC-003-4 Counterpart in the room list
The room list response SHALL include the other member (`counterpart{id, name, avatarUrl}`) for all rooms in one batched query, so the client makes no extra requests (CM-049).

#### Scenario: DM in the room list
- **WHEN** a user lists rooms that include a DM
- **THEN** the DM entry carries the other member as counterpart
- Test: `ChatRoomServiceTest#toResponses_directRoom_showsOtherMemberAsCounterpart`

### Requirement: DM edge cases and authorization
Only the two members SHALL read or send; the same membership checks as group rooms apply. The pair lookup SHALL be a single indexed query on the unique `memberKey`.

#### Scenario: Unknown other user
- **WHEN** a DM is created with a user that does not exist
- **THEN** the response is 404

#### Scenario: DM with oneself
- **WHEN** a user creates a DM with themselves
- **THEN** the response is 400
