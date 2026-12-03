<!--
Title: <type>(<scope>): <short imperative description>. Base: develop.
Rules: AGENTS.md section 6, "Pull requests". Short, plain words, readable without the chat.
Delete every section and line that does not apply, and these comments.
-->

## What and why
<!-- 1-3 short sentences: what changes for users or the system, and why. -->

Refs: CM-___ · Change: `openspec/changes/___` · ADR-___

## Spec coverage
<!-- One line per requirement touched in the delta specs, with the tests that prove it. -->
- ADDED / MODIFIED / REMOVED `AC-___` <requirement name>: `TestClass#method_condition_expectedResult`

## Review
<!-- Fresh-session review (AGENTS.md section 5, step 6). -->
- Reviewer: <model, new session> · Verdict: PASS
- Fixed after review: <finding> (`file:line`)

## Testing
- [ ] `./mvnw verify`: <N> tests pass
- [ ] `npm run lint && npx tsc --noEmit && npm test && npm run build`: <N> tests pass
- [ ] E2E or manual: <what was checked, on which screen sizes>

## Merge and deploy notes
<!-- Only what someone merging or deploying must know. -->
- New dependency: `<name> <version>`, because <reason>
- Order: stacked on #___ / deploy together with #___ / owner action: <action>
- Follow-up: <item, ticket if any>

## Checklist
- [ ] No secrets, tokens or personal data in code or logs
- [ ] New endpoints or STOMP destinations are authorized, and `docs/design/` is updated
- [ ] Nothing outside the change's scope
- [ ] After merge: archive the change (`openspec-archive-change`)
