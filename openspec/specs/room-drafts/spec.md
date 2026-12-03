# room-drafts Specification

## Purpose
Unsent text in the composer survives switching rooms and reloading the tab, so a person who leaves a half-written message does not lose it. The draft is a convenience of the current browser tab only; it is never sent automatically and never leaves the browser.
Converted 1:1 from `docs/specs/SPEC-013-room-drafts.md` (Approved by the owner 2026-10-31; implemented in CM-112, merged). Related: SPEC-004, SPEC-008, SPEC-011, `docs/plan/V0.2-PLAN.md`.
Out of scope: cross-device or cross-tab sync, server-side drafts, attachments or reply targets in drafts (text only), drafts for edits, persistence beyond 24 hours, any new backend API or STOMP destination, and a new dependency.
Implementation touches only `frontend/` (`lib/stores/draftStore.ts`, `ChatInterface`, `MessageInput`, the `authStore` clear hook, the `chatRoomsStore` end-state hook).

## Requirements

### Requirement: AC-013-1 Draft survives a room switch
Text typed in a room SHALL still be in the composer when the user opens another room and returns.

#### Scenario: Switch rooms
- **WHEN** the user types in room A, opens room B and returns to A
- **THEN** the composer shows the same text
- Test: `draft_switchRooms_restoresText`

### Requirement: AC-013-2 Draft storage
Drafts SHALL be stored in `sessionStorage` under key `chatmee:draft:v1:<userId>:<roomId>` with value `{text, updatedAt}` (ISO-8601 UTC). Only text SHALL be stored; no tokens, ids of other users, reply targets or message metadata.

#### Scenario: Write a draft
- **WHEN** a draft is written
- **THEN** only the text and timestamp are stored under the namespaced key
- Test: `draft_write_storesTextOnlyUnderNamespacedKey`

### Requirement: AC-013-3 Draft expiry
A draft whose `updatedAt` is more than 24 hours old SHALL be ignored and removed when read; each edit SHALL refresh `updatedAt`.

#### Scenario: Old draft
- **WHEN** a draft older than 24 hours is read
- **THEN** it is discarded
- Test: `draft_expiredAfter24h_discarded`

### Requirement: AC-013-4 Debounced writes
Writes SHALL be debounced (about 300 ms), an empty or whitespace-only composer SHALL remove the entry, and pending writes SHALL flush on room switch and unmount.

#### Scenario: Clear the text
- **WHEN** the user clears the composer
- **THEN** the entry is removed
- Test: `draft_clearText_removesEntry`

### Requirement: AC-013-5 Clear on confirmed send
The draft SHALL be cleared when the server-confirmed echo of the sent message arrives, not on the optimistic send; a failed send SHALL keep the draft. An echo for another message of the same room SHALL NOT clear it.

#### Scenario: Failed and confirmed sends
- **WHEN** a send fails, or its echo is confirmed
- **THEN** the draft is kept, or cleared
- Tests: `draft_failedSend_keepsText`, `draft_confirmedSend_clears`

### Requirement: AC-013-6 Logout clears drafts
Confirmed logout SHALL clear every draft of the signed-out account through the existing account-cache clearing in `authStore`.

#### Scenario: Logout
- **WHEN** logout is confirmed
- **THEN** all drafts of that account are removed
- Test: `draft_logout_clearsAccountNamespace`

### Requirement: AC-013-7 Other account purge
An expired login SHALL keep drafts, but when a different account is observed, all other-account draft keys SHALL be purged.

#### Scenario: Different account signs in
- **WHEN** a different account is observed in the tab
- **THEN** the other account's drafts are purged
- Test: `draft_differentAccount_purgesOtherNamespace`

### Requirement: AC-013-8 Access lost clears the draft
When the room becomes unavailable to the user (ended with LEFT, REMOVED, DELETED, HIDDEN, DECLINED or EXPIRED, or the counterpart is blocked) the room's draft SHALL be removed.

#### Scenario: Room ends
- **WHEN** the user loses access to a room with a draft
- **THEN** the draft is removed
- Test: `draft_accessLost_cleared`

### Requirement: AC-013-9 Storage unavailable
If `sessionStorage` is unavailable or throws (private mode, quota), the composer SHALL still work with an in-memory draft for the current page lifetime and SHALL show no error.

#### Scenario: Storage throws
- **WHEN** `sessionStorage` throws
- **THEN** the draft falls back to memory without an error
- Test: `draft_storageUnavailable_fallsBackToMemory`

### Requirement: AC-013-11 Draft hint in the room list
The room row SHALL show both the unread badge and the draft hint, and neither replaces the other. While a non-empty draft exists, the preview line SHALL show `Draft: <text>` (truncated, styled as a draft) in place of the last-message preview, and SHALL return to the last message when the draft is cleared. A draft SHALL NOT mark a room read or unread.

#### Scenario: Draft and unread together
- **WHEN** a room has unread messages and a draft
- **THEN** the badge and the draft preview both show
- Test: `roomsList_draftAndUnread_showsBadgeAndDraftPreview`

### Requirement: AC-013-10 Never auto-send
Drafts SHALL NOT be sent without an explicit user send action.

#### Scenario: Reload with a draft
- **WHEN** the tab reloads with a draft
- **THEN** the draft is restored but not sent
- E2E: `drafts.spec.ts`

### Requirement: Draft edge cases and privacy
Corrupt JSON or a wrong shape in storage SHALL be ignored and removed; a draft longer than the message limit SHALL be restored as typed, with the existing send validation applying; two tabs SHALL keep separate drafts with no sync. The key namespace includes the authenticated `userId`, so one account never reads another's draft. Draft text SHALL NOT be logged.

#### Scenario: Corrupt entry
- **WHEN** a stored draft has corrupt JSON
- **THEN** it is ignored and removed
