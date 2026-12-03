# user-search Specification

## Purpose
Users find other people by name to start a DM or add them to a room, without exposing anyone's email.
Converted 1:1 from `docs/specs/SPEC-006-user-discovery.md` (Approved 2026-10-12; amended by SPEC-009 AC-009-17).
Out of scope: search by email and friend lists. Blocked users are excluded from search both ways (AC-009-17, see `membership-consent-safety`).
Endpoint: `GET /api/v1/users?query=&page=&size=` (CM-047).

## Requirements

### Requirement: AC-006-1 Search results without email
Search SHALL return `UserSummary{id, name, avatarUrl}` pages without email, and the page size SHALL be capped (default 20, maximum 50). An empty query lists users. A minimum query length is not enforced (D-21: deferred to v1).

#### Scenario: Results carry no email
- **WHEN** an authenticated user searches by part of a name
- **THEN** each result contains only `id`, `name` and `avatarUrl`
- Tests: `UserApiControllerTest#searchUsers_authenticated_returnsNoEmail`, `UserServiceTest#searchUsers_matchingUsers_mapsToSummaryWithoutEmail`

#### Scenario: Oversized or invalid paging is clamped
- **WHEN** the caller asks for a page size above 50 or invalid paging values
- **THEN** the page and size are clamped to the allowed range
- Test: `UserServiceTest#searchUsers_oversizedOrInvalidPaging_clampsPageAndSize`

### Requirement: AC-006-2 Caller excluded and search rate limited
Results SHALL exclude the caller, and search SHALL be rate limited by the REST limit of 100 requests per minute per user. Results are not ranked by match quality (D-21: deferred to v1).

#### Scenario: Caller is never in the results
- **WHEN** the caller's own name matches the query
- **THEN** the caller is not returned, and matching is case-insensitive
- Tests: `UserServiceTest#searchUsers_anyQuery_excludesCaller`, `UserRepositoryIT#findByNameContainingIgnoreCaseAndIdNot_caseInsensitive_excludesCaller`

### Requirement: AC-006-3 No provider lookup
The system SHALL NOT offer a lookup by `provider/providerId`.

#### Scenario: Provider endpoint does not exist
- **WHEN** a client calls a provider lookup endpoint
- **THEN** the response is 404
- Test: `UserApiControllerTest#providerEndpoint_returns404`

### Requirement: AC-006-4 Literal matching
Regex characters in the query SHALL match literally (no regex injection).

#### Scenario: Wildcard and unbalanced parenthesis match literally
- **WHEN** the query contains a regex wildcard or an unbalanced parenthesis
- **THEN** it matches only names containing those characters literally
- Tests: `UserRepositoryIT#findByNameContainingIgnoreCaseAndIdNot_regexWildcard_matchesLiterally`, `UserRepositoryIT#findByNameContainingIgnoreCaseAndIdNot_unbalancedParenthesis_matchesLiterally`

### Requirement: Errors and authorization
Any authenticated user SHALL be able to search. Only the caller's own profile (`/api/v1/auth/me`) SHALL contain an email.

#### Scenario: Unknown user id
- **WHEN** a client calls `GET /api/v1/users/{id}` with an unknown id
- **THEN** the response is 404
- Test: `UserApiControllerTest#getUserById_notFound_returns404`

#### Scenario: Unauthenticated search
- **WHEN** an unauthenticated client searches
- **THEN** the response is a 401 ProblemDetail
- Test: `UserApiControllerTest#searchUsers_unauthenticated_returns401`

### Requirement: Search input debounce
The frontend SHALL debounce search input by 300 ms.

#### Scenario: Typing quickly sends one request
- **WHEN** the user types several characters within 300 ms
- **THEN** only one search request is sent
- Test: `lib/stores/usersStore.test.ts`
