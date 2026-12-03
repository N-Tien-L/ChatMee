# auth Specification

## Purpose
Users sign in with Google or GitHub, without a ChatMee password. The backend creates or updates the user profile and keeps the session in an HttpOnly cookie. The SPA reaches the backend through same-origin rewrites.
Converted 1:1 from `docs/specs/SPEC-001-auth-oauth2.md` (Approved 2026-10-12; v0 decisions D-07..D-09 in `docs/plan/MVP_V0_PLAN.md`). Related: ADR-0004, `docs/design/error-handling.md`, `docs/design/websocket-protocol.md`.
Out of scope: local accounts or passwords; linking several providers to one account (users are matched by provider and provider id only). Account deletion and profile editing are v1 (profile editing conflicts with AC-001-2).
Status notes ("Status: ...") are copied from the legacy spec at conversion time (2026-12-03) and may lag the code.

## Requirements

### Requirement: AC-001-1 First login creates the user
On a first Google or GitHub login with a successful callback, the system SHALL create a `User` unique on `(provider, providerId)` and redirect the browser to `/dashboard`.

#### Scenario: New and existing providers
- **WHEN** the OAuth callback succeeds for a new or existing provider account
- **THEN** a serializable internal principal is returned and the user exists once
- Test: `CustomOAuth2UserServiceTest#loadUser_existingAndNewProviders_returnsSerializableInternalPrincipal`

### Requirement: AC-001-2 Repeat login updates the profile
When an existing user logs in again, the system SHALL update `name` and `avatarUrl` and SHALL NOT create a duplicate, even for two concurrent logins (unique index). Status: partially implemented; the upsert updates the profile, but there is no unique index on `(provider, providerId)` and no concurrency test (planned v1, D-09).

#### Scenario: Second login
- **WHEN** an existing user logs in again
- **THEN** the profile fields are refreshed and no second user is created

### Requirement: AC-001-3 Current user endpoint
`GET /api/v1/auth/me` SHALL return 200 with `ApiResponse<AuthResponse>` = `{data: {authenticated: true, user: {id, name, email, avatarUrl, provider}, message}}` when signed in, and a 401 ProblemDetail when not. A 401 from this endpoint is the guest check; there is no separate status endpoint (`/api/v1/auth/status` was removed in CM-042, D-07, D-08).

#### Scenario: Signed-in caller
- **WHEN** a signed-in user calls `/api/v1/auth/me`
- **THEN** the response is 200 with the caller's own profile
- Test: `AuthControllerWebMvcTest#getCurrentUser_knownUser_returnsOwnProfile`

#### Scenario: Guest caller
- **WHEN** an unauthenticated client calls `/api/v1/auth/me`
- **THEN** the response is a 401 ProblemDetail without a redirect
- Test: `AuthControllerWebMvcTest#getCurrentUser_unauthenticated_returns401ProblemWithoutRedirect`

#### Scenario: Removed status endpoint
- **WHEN** a client calls `/api/v1/auth/status`
- **THEN** an anonymous client gets 401 and an authenticated client gets 404
- Tests: `AuthControllerWebMvcTest#getAuthStatus_removed_anonymousReturns401Problem`, `AuthControllerWebMvcTest#getAuthStatus_removed_authenticatedReturns404`

### Requirement: AC-001-4 Logout
`POST /logout` SHALL destroy the session, and GET SHALL NOT log out. The client SHALL clear its local state only after the server confirmed the logout; a failed logout keeps the state and shows an error. Status: server implemented; client part planned (CM-069).

#### Scenario: POST logs out, GET does not
- **WHEN** a client sends `POST /logout`, or `GET /logout`
- **THEN** POST redirects after destroying the session, and GET leaves the session intact
- Tests: `CsrfSecurityTest#postLogout_redirects`, `CsrfSecurityTest#getLogout_doesNotLogout`

### Requirement: AC-001-5 Failed callback
A failed OAuth callback SHALL redirect to `/login?error=true`, and the frontend SHALL show a toast. Status: partially implemented (Spring's default failure redirect; no test); planned CM-069.

#### Scenario: Provider callback fails
- **WHEN** the OAuth callback fails
- **THEN** the browser lands on `/login?error=true` and a toast is shown

### Requirement: AC-001-9 Signed-in user opening login
A signed-in user who opens `/login` SHALL be sent to `/dashboard` with `router.replace` (no message, `/login` not kept in history). The decision SHALL come from `/auth/me`, never from the cookie or a persisted flag; nothing auth-related in localStorage gates behaviour, and the WebSocket SHALL connect only after `/auth/me` succeeded. Status: planned (CM-069).

#### Scenario: Signed-in user visits login
- **WHEN** a signed-in user opens `/login`
- **THEN** `/auth/me` succeeds and the app replaces the route with `/dashboard`

### Requirement: AC-001-6 Session cookie and CSRF
The session cookie SHALL be `HttpOnly`, `Secure` (prod) and `SameSite=Lax`, and CSRF SHALL be enabled for state-changing requests (SPA cookie CSRF, CM-010).

#### Scenario: CSRF token checks
- **WHEN** a state-changing request has no token, the SPA token, or a mismatched token
- **THEN** it is rejected with 403, accepted, or rejected with 403 respectively
- Tests: `CsrfSecurityTest#postWithoutCsrf_returnsForbidden`, `CsrfSecurityTest#postWithSpaToken_returnsOk`, `CsrfSecurityTest#postWithMismatchedSpaToken_returnsForbidden`

### Requirement: AC-001-7 No sensitive data in logs
Logs SHALL NOT contain session ids, emails or raw OAuth attributes. Only `requestId` and `userId` are added to the MDC (CM-051b). Verified by code review (SEC-REVIEW 2026-10-09), no automated test.

#### Scenario: Login is logged
- **WHEN** a user logs in
- **THEN** no session id, email or raw OAuth attribute appears in the logs

### Requirement: AC-001-8 Identity from the session principal
The caller's identity in every API SHALL come from the session principal (`UserPrincipal`, internal user id), never from the request body.

#### Scenario: Controller resolves the current user
- **WHEN** a controller needs the caller's id
- **THEN** it is resolved from the principal, and no controller holds repository fields or OAuth2User parameters
- Tests: `CurrentUserArgumentResolverTest#resolveArgument_userPrincipal_returnsInternalId`, `ControllerArchitectureTest#controllers_allClasses_haveNoRepositoryFieldsOrOAuth2UserParameters`

### Requirement: Session edge cases
The system SHALL handle missing emails, expired or stale sessions, and a rejected `ws-token` without breaking the UI or looping redirects.

#### Scenario: GitHub hides the email
- **WHEN** GitHub returns no email
- **THEN** the user has `email = null` and the UI still works (200)

#### Scenario: Old principal
- **WHEN** an old session holds a pre-CM-040 principal
- **THEN** it is treated as unauthenticated (401)

#### Scenario: No cookie on dashboard
- **WHEN** a browser without a session cookie opens `/dashboard`
- **THEN** the frontend redirects to `/login` (UX only; currently `proxy.ts`, 307)

#### Scenario: ws-token rejected
- **WHEN** `ws-token` answers 401
- **THEN** the client stops reconnecting and goes to `/login` (SPEC-008 AC-008-14)

#### Scenario: Expired session
- **WHEN** the session expires while the user is active
- **THEN** the next API call returns 401 and the frontend navigates to `/login`

#### Scenario: Stale cookie on login
- **WHEN** a browser with a stale session cookie opens `/login`
- **THEN** the form is shown without a redirect loop

### Requirement: Authorization rules
`/api/**` SHALL return 401 or 403 ProblemDetail without redirects, while browser routes keep the `/login` entry point. Users SHALL be matched only by `(provider, providerId)`, with no account linking by email. The WebSocket SHALL be authenticated separately with a single-use token (ADR-0004, see `messaging-realtime`). The OAuth endpoints and health probes are not rate limited (see `rate-limiting` AC-007-5).

#### Scenario: Unauthenticated API call
- **WHEN** an unauthenticated client calls any `/api/**` endpoint
- **THEN** it gets a 401 ProblemDetail, not a redirect to a login page
