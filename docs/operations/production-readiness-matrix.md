# Phase 2A.6 readiness

**NO-GO**. Use the [current manifest](phase-2a6-release.json). Keep operational evidence private.

| Check | Result |
| --- | --- |
| [Physical devices](manna-pos-device-acceptance.md) | PASS by Owner on 18 December 2026 WITA. Repeat only for directly affected device behavior. |
| Automated regression and isolated rehearsal | PASS for the recorded candidate |
| Image verification | PASS in CI and on Render for candidate and fallback |
| Continuous 2-hour Render validation | Not started. [Owner deviation](phase-2a6-render.md) supersedes the historical 10-hour gate. No 10-hour PASS |
| First seven days | Planned after separately approved cutover |
| Recovery data reconciliation | PASS on the isolated copy |
| Service recovery objectives | Open |
| Managed cutover and fallback | Open |
| Independent key custody and rotation | Open |
| Release approval | Pending separate Owner decision |

Apply the duration and hosting changes above to the [acceptance criteria](https://github.com/mpb-ui/Manna-POS/blob/d3ff2e7dd9471e5cd50d8dc69843c494320093ac/docs/operations/production-readiness-matrix.md#required-checks-before-sign-off) and [runbook](production-cutover-runbook.md). For the physical device step, use the Owner confirmation above.
