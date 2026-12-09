# Worker Report: <CM-xxx> / <slice>

> Fill every section. An empty section is `None` or `not verified`; never drop a
> heading and never invent command output. Use the exact report path from the
> task contract.

## 1. Status

- **Status:** `DONE` | `PARTIAL` | `BLOCKED`
- **Confidence:** `HIGH` | `MEDIUM` | `LOW`
- **Model/provider:** `<verified id>`
- **Summary (<= 3 lines):** `<what changed and what was verified>`

## 2. Assigned tasks

- [x] `<task>` - evidence: `<file/function/test name>`
- [ ] `<task>` - exact reason: `<why it is incomplete>`

## 3. Files changed

- `<M|A|D> <path>` (+`<X>` / -`<Y>`): `<one-line description>`

## 4. Verification

- `<command>`: **PASS** | **FAIL** (exit code `<N>`)
  - `<decisive output line, test count, or <= 30 lines of core error>`

Repeat for every narrow check. Do not paste a full log unless the failure is unclear
without it.

## 5. Spec and AC mapping

- `<AC id / requirement>`: `<code path, test name, or command that proves it>`
- `<AC id / requirement>`: `<...>`

## 6. Deviations, assumptions and risks

- `<assumption about an API, data shape, test harness or acceptance criterion>`
- `<deviation from the contract, or "None">`

If an assumption could change the diff, say which smaller diff you chose and why.

## 7. Not verified / follow-ups

- `<anything you could not prove, or "None">`
- `<new finding that belongs in a separate ticket, or "None">`

## 8. Final line

`REPORT_STATUS: <DONE|PARTIAL|BLOCKED>`