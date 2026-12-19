# Phase 2A.6 readiness

**NO-GO**. Use the [current manifest](phase-2a6-release.json). Keep operational evidence private.

| Check | Result |
| --- | --- |
| [Physical devices](manna-pos-device-acceptance.md) | PASS by Owner on 18 December 2026 WITA. Repeat only for directly affected device behavior. |
| Automated regression and isolated rehearsal | Corrected candidate targeted and isolated integration CI PASS; offline cutover/fallback PASS; macOS WebKit cancelled job rerun PASS, Windows Chromium PASS |
| Image verification | Corrected candidate and fallback exact GHCR and Render immutable digest identity PASS (lockfile matched); no POS or database runtime in identity check |
| Continuous 2-hour Render validation | Completed duration; **FAIL** final retail stock reconciliation. Prior image only. Corrected-candidate soak not started; requires fresh isolated target and preflight. [Owner deviation](phase-2a6-render.md) supersedes the historical 10-hour gate. No 10-hour PASS |
| Retail/production stock blocker | Duplicate fixture productId and conflicting runtime resolution reproduced; stock fix targeted and integration regression PASS. Hosted data confirmation and corrected candidate requalification pending. |
| First seven days | Planned after separately approved cutover |
| Recovery data reconciliation | PASS on the isolated copy |
| Service recovery objectives | Open |
| Managed cutover and fallback | Cutover/private verification PASS on prior candidate; guarded fallback not reached and remains open |
| Independent key custody and rotation | Open |
| Release approval | Pending separate Owner decision |

Apply the duration and hosting changes above to the [acceptance criteria](https://github.com/mpb-ui/Manna-POS/blob/d3ff2e7dd9471e5cd50d8dc69843c494320093ac/docs/operations/production-readiness-matrix.md#required-checks-before-sign-off) and [runbook](production-cutover-runbook.md). For the physical device step, use the Owner confirmation above.


The prior result must not be reclassified as PASS. The source change affects inventory mutation and readiness. Corrected fixture linkage regression, integration CI and pinned GHCR image verification have passed. Render identity check has passed. Require corrected-candidate mixed workload requalification before approval. Preserve evidence not affected by the changes; do not repeat physical device UAT. The R2 old-key location is unresolved; a fresh isolated pair and new archive may demonstrate rotation prospectively, not restore of historical archives.
