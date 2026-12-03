# presence-typing Specification

## Purpose
Users see who is online and who is typing in the current room. The server decides presence from authenticated STOMP sessions, so a client cannot fake someone else's state, and presence stays correct with several backend instances.
Converted 1:1 from `docs/specs/SPEC-005-presence-typing.md` (Approved 2026-10-12; AC-005-4 deferred to v1, decision D-10). Related: ADR-0002, `docs/design/websocket-protocol.md`.
Out of scope: "last seen" timestamps and invisible mode.
Decisions: presence stays global in v0 (D-10). The `/app/presence` beat every 30 s per tab is kept in v0; whether it is needed is a v1 cleanup (D-14).
Status notes are copied from the legacy spec at conversion time (2026-12-03) and may lag the code.

## Requirements

### Requirement: AC-005-1 Online while a session exists
A user SHALL be online while at least one authenticated STOMP session exists, and offline after the last session closes with a 10 s grace period (CM-043).

#### Scenario: Tabs and instances come and go
- **WHEN** sessions disconnect and reconnect across two instances and several tabs
- **THEN** only real transitions are published, all tabs are kept, and the last session gets the grace period
- Tests: `PresenceRegistryIT#sessions_twoInstances_disconnectAndReconnectPublishOnlyTransitions`, `PresenceRegistryIT#sessions_concurrentInstances_preserveAllTabsAndLastSessionGrace`

### Requirement: AC-005-2 Server-decided presence
Presence SHALL be decided by the server; a client SHALL NOT report presence for someone else or set itself offline (CM-043).

#### Scenario: Forged offline event
- **WHEN** a client sends a presence event with a forged identity or an offline state
- **THEN** it cannot set anyone offline, and sessions are registered from the authenticated Principal
- Tests: `PresenceWebSocketControllerTest#handlePresenceEvent_forgedOfflineIdentity_cannotSetOffline`, `PresenceEventListenerTest#handleWebSocketConnectListener_authenticatedPrincipal_registersSession`

### Requirement: AC-005-3 Shared state across instances
All backend instances SHALL read shared session state and fan out Redis transitions (CM-043).

#### Scenario: Instance expires
- **WHEN** an instance stops refreshing its sessions
- **THEN** its sessions are pruned without a disconnect, and subscribers forward transitions without mutating the registry
- Tests: `PresenceRegistryIT#sweep_expiredInstance_prunesSessionsWithoutDisconnect`, `RedisPresenceSubscriberTest#onMessage_validOnlineMessage_forwardsWithoutMutatingRegistry`, `PresenceRegistryIT#refresh_registryRecovery_removesStaleOwnedSessionsAndRestoresLiveOnes`

### Requirement: AC-005-4 Presence only for related users
`GET /presence?userIds=` SHALL return presence only for related users (sharing a room). Status: not implemented and deferred to v1 (D-10); today `GET /api/v1/online-users` returns every online id to any authenticated user and `/topic/presence` is global, a documented v0 gap.

#### Scenario: Unrelated user asks for presence
- **WHEN** a user asks for the presence of someone they share no room with
- **THEN** that user's presence is not returned (v1 target)

### Requirement: AC-005-6 Presence snapshot on connect
After the STOMP session reaches `connected` (first connect and every reconnect), the client SHALL load `GET /api/v1/online-users` once and replace its online set; until the first snapshot the presence dot SHALL be neutral (not "offline"); a failed fetch SHALL keep the previous set and retry on the next reconnect. Status: planned (CM-064 snapshot, CM-065 dot states).

#### Scenario: Reconnect loads a snapshot
- **WHEN** the session reconnects
- **THEN** the client fetches the online users once and replaces its set

### Requirement: AC-005-5 Typing indicator
Typing SHALL use SEND `/app/rooms/{id}/typing {typing}`; the server SHALL check membership, take the user from the Principal and broadcast on `/topic/rooms/{id}/typing`; the server SHALL throttle typing (10 frames per 5 s per user across rooms, CM-056); the client SHALL clear "typing" after 5 s without events. Status: server implemented (CM-042); client clearing planned (CM-065).

#### Scenario: Forged or non-member typing
- **WHEN** a typing event carries a forged identity, or comes from a non-member
- **THEN** the Principal's identity is broadcast, or the event is dropped
- Tests: `TypingControllerTest#handleTypingEvent_forgedIdentity_broadcastsPrincipalIdentity`, `TypingControllerTest#handleTypingEvent_nonMember_dropsEvent`

#### Scenario: Typing over the limit
- **WHEN** typing or presence frames exceed their limits
- **THEN** they are dropped silently
- Test: `WsRateLimitInterceptorTest#preSend_typingOrPresenceOverLimit_dropsFrameSilently`

### Requirement: Presence edge cases
A network drop without a DISCONNECT frame SHALL close the session on heartbeat timeout and then mark the user offline; a user with several tabs SHALL stay online while at least one tab is connected; sessions of a crashed instance SHALL expire from the registry. Presence reports are limited to 20 per minute per user (CM-056) and presence events log at DEBUG (CM-051b).

#### Scenario: Silent network drop
- **WHEN** a client disappears without sending DISCONNECT
- **THEN** the heartbeat timeout closes the session and the user goes offline after the grace period
