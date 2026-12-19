# Phase 2A.6 readiness

**NO-GO**. Use the [current manifest](phase-2a6-release.json). Keep operational evidence private.

| Check | Result |
| --- | --- |
| [Physical devices](manna-pos-device-acceptance.md) | PASS by Owner on 18 December 2026 WITA. Repeat only for directly affected device behavior. |
| Automated regression and isolated rehearsal | Corrected candidate targeted retail, synthetic Scan and Buku Nota NCR, integration CI and offline cutover/fallback PASS. macOS WebKit cancelled job rerun PASS, Windows Chromium PASS. |
| Image verification | Exact corrected candidate and fallback GHCR and Render immutable digest identity PASS. |
| Continuous corrected 2-hour Render validation | PASS — one continuous 7,200.001s mixed workload, all slots, zero request errors, financial, permission and manual/retail inventory reconciliation PASS. The earlier failed retail soak remains FAIL on the earlier image; the Owner's [duration deviation](phase-2a6-render.md) is not a ten-hour PASS. |
| Resource review | PASS for sampled app and PostgreSQL memory limits; no OOM or unexpected restart. Review separate provider CPU and DB connections and three process-heap windows in private evidence. Two hours cannot exclude slower leaks. |
| Latency review | OPEN — corrected endpoint p50/p95/p99 evaluated privately. Report, Suggestions, Payment, PIC and Status require review; no numeric hard latency SLO in existing acceptance criteria. No invented PASS. |
| First seven days | Planned after separately approved cutover. |
| Recovery data reconciliation | PASS on prior isolated copy; not service recovery timing. |
| Service-level RPO/RTO | OPEN — Owner-approved maximum 60 minutes each; separate managed recovery target plus reconciled ACKs and private application readiness not yet proven. |
| Managed cutover/fallback | Strict TLS, cutover and private validation PASS on corrected candidate. Hosted same-database fallback BLOCKED after mixed workload: fence assertion stopped operator before confirmed fallback admission/ACK reconciliation. Do not reopen or roll back to legacy without verified persisted state. |
| Independent key custody/rotation/restore | BLOCKED — fresh prospective A/B rehearsal authorized, separate writer/reader credentials and independent retention pending. No historical archive recovery claim. |
| Staging cleanup | External ACL empty verified; workers suspended; retain required staging DB sources for fallback and recovery. |
| Release approval | Pending separate Owner decision. |

Apply the duration and hosting changes to the [existing acceptance criteria](https://github.com/mpb-ui/Manna-POS/blob/d3ff2e7dd9471e5cd50d8dc69843c494320093ac/docs/operations/production-readiness-matrix.md#required-checks-before-sign-off), and follow the [cutover and rollback runbook](production-cutover-runbook.md). Retain still-valid evidence; do not rerun the soak or physical UAT unless the candidate changes in an impacting way. Do not merge or change production before all blocking gates pass and Owner approval.
