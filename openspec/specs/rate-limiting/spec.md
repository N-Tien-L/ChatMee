# rate-limiting Specification

## Purpose
Protect the API and the chat from floods and abuse, without letting one attacker lock other users out.
Converted 1:1 from `docs/specs/SPEC-007-rate-limiting.md` (Approved 2026-10-12; daily action buckets added by SPEC-009 AC-009-29). Related: ADR-0002, `docs/design/error-handling.md`, `docs/design/websocket-protocol.md`.
Out of scope: edge/CDN rate limiting and CAPTCHA.
Mechanism: fixed windows in Redis (`INCR` + `EXPIRE`), one Redis round trip per counted request. Keys: `user:<internal id>` for signed-in requests, `ip:<remote address>` otherwise, `ws:<user>:<destination>` for STOMP frames.

## Requirements

### Requirement: AC-007-1 REST limits
Anonymous callers SHALL get 20 requests per minute per remote address, and signed-in users 100 per minute per user. Over the limit the response SHALL be a 429 ProblemDetail with `Retry-After`; every counted response SHALL carry `X-RateLimit-Limit` and `X-RateLimit-Remaining`. Status: implemented (CM-030).

#### Scenario: Over the limit
- **WHEN** a caller exceeds its per-minute limit
- **THEN** the response is 429 ProblemDetail with `Retry-After` and the request does not continue
- Test: `RateLimitingFilterTest#filter_exceededLimit_returns429ProblemWithoutContinuing`

#### Scenario: Under the limit
- **WHEN** a caller is under its limit
- **THEN** the rate-limit headers are set and the request continues; signed-in users are keyed on their user name; a fresh anonymous client is counted exactly once
- Tests: `RateLimitingFilterTest#filter_underLimit_setsHeadersAndContinues`, `RateLimitingFilterTest#filter_authenticatedUser_keysOnUserName`, `RateLimitingIT#anonymousRequest_freshClient_isCountedExactlyOnce`

### Requirement: AC-007-2 Forwarded header cannot change the key
A forged `X-Forwarded-For` SHALL NOT change the key; only Tomcat's trusted-proxy resolution (`server.forward-headers-strategy=native` in prod) applies.

#### Scenario: Spoofed forwarded header
- **WHEN** a request carries a forged `X-Forwarded-For`
- **THEN** it is keyed on the remote address
- Test: `RateLimitingFilterTest#filter_spoofedForwardedFor_keysOnRemoteAddress`

### Requirement: AC-007-3 STOMP chat limit
A user SHALL send at most 10 chat messages per 5 s; over the limit the frame SHALL be dropped, the connection SHALL stay open, and the sender SHALL get a private `RATE_LIMITED` error. Typing (10 per 5 s) and presence (20 per 60 s) frames over their limits are dropped silently. Status: implemented (CM-056).

#### Scenario: Eleventh chat frame in a window
- **WHEN** a user sends more than ten chat frames in one 5 s window
- **THEN** the eleventh is dropped and the sender gets a `RATE_LIMITED` error carrying its tempId
- Tests: `WsRateLimitInterceptorTest#preSend_chatOverLimit_dropsFrameAndSendsRateLimitedErrorWithTempId`, `WsRateLimitIT#chatFrames_moreThanTenInOneWindow_dropsTheEleventh`

### Requirement: AC-007-4 Fail-open on Redis failure
If Redis fails, requests SHALL pass (fail-open) and a WARN SHALL be logged. Status: partially implemented; there is no metric (D-22: the metric is v1).

#### Scenario: Redis unavailable
- **WHEN** Redis cannot be reached during a check
- **THEN** the request passes and a WARN is logged
- Test: `RateLimitingServiceTest#check_redisUnavailable_failsOpen`

### Requirement: AC-007-5 Unlimited health and OAuth paths
`/actuator/health` and the OAuth2 authorization and callback endpoints SHALL NOT be rate limited, because every anonymous visitor reaches the backend from the proxy address. Status: implemented (CM-057).

#### Scenario: Health and login paths skip the limiter
- **WHEN** an anonymous client calls health, or more OAuth login redirects than the anonymous limit arrive from one proxy address
- **THEN** none of them returns 429
- Tests: `RateLimitingIT#health_anonymous_isNotRateLimited`, `RateLimitingIT#oauthLoginRedirect_moreRequestsThanAnonymousLimitFromOneProxyAddress_neverReturns429`, `RateLimitingFilterTest#filter_loginAndHealthPaths_skipRateLimit`

### Requirement: AC-007-6 Daily action limits
Per-user daily action limits SHALL apply (SPEC-009 AC-009-29): room creation 20, invitations 50, DM requests 20, reports 10. Over the limit the response SHALL be a 429 `RATE_LIMITED` ProblemDetail with `Retry-After`. Same fixed-window mechanism, key `action:<name>:<user>`, fail-open.

#### Scenario: Twenty-first DM request in a day
- **WHEN** a user sends a 21st DM request in one day
- **THEN** the call fails with `RATE_LIMITED` and `Retry-After`
- Tests: `RateLimitingServiceTest#checkDailyAction_twentyFirstDmRequest_throwsRateLimitExceededWithRetryAfter`, `GlobalExceptionHandlerTest#getRoom_dailyLimitReached_returns429ProblemWithRetryAfter`

#### Scenario: Redis unavailable for a daily bucket
- **WHEN** Redis is unavailable during a daily check
- **THEN** the action passes and a WARN is logged without content
- Test: `RateLimitingServiceTest#checkDailyAction_redisUnavailable_failsOpenAndLogsWarnWithoutContent`

### Requirement: Shared proxy address behaviour
Anonymous traffic arriving through the frontend rewrite SHALL share one address bucket, and only non-login anonymous paths SHALL be counted. Keying by the real client address needs a trusted header and an ADR (v1, D-22).

#### Scenario: Anonymous traffic through the proxy
- **WHEN** more than 20 anonymous non-login requests per minute arrive through the proxy address
- **THEN** further requests get 429
