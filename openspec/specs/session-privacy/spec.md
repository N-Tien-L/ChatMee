# session-privacy Specification

## Purpose
Close the session revocation, global presence, same-account tab synchronization and inbound ordering gaps of v0 for the M1 candidate. The owner selected current-session logout, not account-wide or device-wide logout.
Converted 1:1 from `docs/specs/SPEC-011-m1-session-and-privacy.md` (Approved by the owner request 2026-10-26). Related: SPEC-001, SPEC-004, SPEC-005, SPEC-008, SPEC-009, `docs/design/m1-session-and-privacy.md`. This additive post-v0 scope supersedes only the corresponding v0 deferrals (presence AC-005-4, core loop AC-008-16 and the 2026-10-16 known gaps); historical approved text is preserved.
Out of scope: shared HTTP sessions, multiple backend processes, logout-all-devices UI, new OAuth providers, dependency or framework upgrades, message sequence or replay guarantees, read receipts, production operations, and real-provider or device certification. No account-wide logout is authorized; release lineage (OQ-02), real-provider and device smoke (OQ-03) and residual-risk acceptance remain owner gates.

## Requirements

### Requirement: AC-011-1 Current-session logout revokes sockets
A valid current-session logout or actual idle expiry SHALL prevent further inbound and outbound use by its sockets, close them and revoke unused tokens, while another independent session of the same account SHALL stay connected and able to send.

#### Scenario: Two tabs sharing a session
- **WHEN** an HTTP session shared by two tabs ends
- **THEN** both sockets end

#### Scenario: Independent session of the same account
- **WHEN** the same account is signed in from an independent browser session and one session logs out
- **THEN** only the issuing session's sockets end

### Requirement: AC-011-2 Token bound to its session
A ws-token SHALL remain single-use with at most a 60-second TTL and SHALL be usable only while its issuing HTTP session remains valid. A rejected CSRF logout SHALL change nothing. Session and token ids and credentials SHALL NOT appear in application logs or native payloads.

#### Scenario: Token races with invalidation
- **WHEN** token issue or CONNECT races with session invalidation, or a pending token is used after a backend restart
- **THEN** the system fails closed with no surviving binding, and reauthentication is expected

### Requirement: AC-011-3 Presence limited to related users
The online-users snapshot and each presence frame SHALL disclose only the caller or people sharing an active PUBLIC, PRIVATE or ACTIVE DM room. An unaccepted DM request SHALL NOT establish that relationship. Hidden active DMs retain membership, and blocking keeps the existing shared-group semantics.

#### Scenario: Registry unavailable
- **WHEN** the presence registry is unavailable
- **THEN** only a filtered local fallback is used and the audience is never broadened

### Requirement: AC-011-4 Presence visibility ends with the relationship
Leaving, removal or deletion SHALL end presence visibility when no other active shared room exists. Delivery SHALL recheck authorization, and a database failure SHALL drop the frame. A lifecycle refetch SHALL replace the browser's filtered presence set.

#### Scenario: Last shared room left
- **WHEN** two users stop sharing any active room
- **THEN** neither receives the other's presence

### Requirement: AC-011-5 Same-account tab synchronization
Block and unblock changes SHALL refresh the blocker's other connected tabs without telling the blocked account who blocked it, and declining a DM request SHALL refresh the recipient's other tabs. Server send checks and generic errors remain authoritative.

#### Scenario: Block from one tab
- **WHEN** a user blocks someone in one tab
- **THEN** their other tabs refresh and the blocked account receives no notice

### Requirement: AC-011-6 Inbound order with safe rejection
Inbound processing order SHALL be preserved per STOMP connection. Invalid, missing or reused tokens, forbidden subscriptions and Redis-unavailable authentication SHALL still return a safe ERROR and close, with no swallowed rejection and no secret-bearing frame or log.

#### Scenario: Subscribe then send
- **WHEN** a client sends SUBSCRIBE immediately followed by SEND
- **THEN** they are processed in that order

### Requirement: AC-011-7 Candidate gates
All repository gates and the complete isolated E2E command SHALL pass on the final named candidate; real Google and GitHub and physical mobile smoke remain owner checks.

#### Scenario: Candidate verification
- **WHEN** a candidate is named
- **THEN** both verify gates and the isolated E2E suite pass on it

### Requirement: Session and privacy constraints
Identity and session SHALL be server-derived, with no new `permitAll` or actuator endpoint, no CSRF or CORS relaxation, no wider origin and no client-supplied session authority. Current-session expiry SHALL be checked without extending HTTP idle time through WebSocket heartbeats. One backend process is retained; token binding metadata expires with the token, and disconnect and session end clean up owned mappings. Authorization checks stay uncached where caching would allow stale access.

#### Scenario: Heartbeats do not extend the session
- **WHEN** a socket keeps sending heartbeats while the HTTP session is idle
- **THEN** the HTTP session still expires on its idle timeout
