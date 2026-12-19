# Phase 2A.6 readiness

**GO for final Owner approval — production execution NOT authorized.** All mandatory controlled rehearsal/validation gates are evidenced PASS for the pinned executable candidate; actual integration and production preflight/admission checks remain required. Use the [current manifest](phase-2a6-release.json). Keep operational evidence private.

| Check | Result |
| --- | --- |
| [Physical devices](manna-pos-device-acceptance.md) | PASS by Owner on 18 December 2026 WITA. Repeat only for directly affected device behavior. |
| Automated regression and isolated rehearsal | Corrected candidate targeted retail, synthetic Scan and Buku Nota NCR, integration CI and offline cutover/fallback PASS. macOS WebKit cancelled job rerun PASS, Windows Chromium PASS. |
| Image verification | Exact corrected candidate and fallback GHCR and Render immutable digest identity PASS. |
| Continuous corrected 2-hour Render validation | PASS — one continuous 7,200.001s mixed workload, all slots, zero request errors, financial, permission and manual/retail inventory reconciliation PASS. The earlier failed retail soak remains FAIL on the earlier image; the Owner's [duration deviation](phase-2a6-render.md) is not a ten-hour PASS. |
| Resource review | PASS for sampled app and PostgreSQL memory limits; no OOM or unexpected restart. Review separate provider CPU and DB connections and three process-heap windows in private evidence. Two hours cannot exclude slower leaks. |
| Latency review | REVIEWED — no existing numeric hard latency SLO; no invented PASS. Report, Suggestions, Payment, PIC and Status exhibit material tail latency; profile/optimize after release if Owner accepts residual risk, monitor intensively for seven days. |
| First seven days | Planned after separately approved cutover. |
| Recovery data reconciliation | PASS on prior isolated copy; not service recovery timing. |
| Service-level RPO/RTO | PASS — separate managed PITR target, strict TLS, exact candidate application privately verified, 402 ACKs reconciled, zero lost. RPO 10.853 s (last recovered ACK age 302.734 s); RTO 773.338 s from initial attempted incident including provider wait, closed/fenced at 776.387 s. Both ≤60 min. |
| Managed cutover/fallback | PASS — strict TLS, managed cutover and private validation, corrected mixed workload and same-database immutable fallback. 400 paid ACKs + candidate/fallback sentinels reconciled, 53,022 prior business records preserved, final closed/fenced. No legacy rollback after reopen. |
| Independent key custody/rotation/restore | PASS — fresh A/B Writer encrypted publish/readback ([run 50467943430](https://github.com/mpb-ui/Manna-POS/actions/runs/50467943430)) and separate Reader-only retry ([run 50488027775](https://github.com/mpb-ui/Manna-POS/actions/runs/50488027775)) restored both original archives into independent disposable targets; both wrong keys rejected, full destination verification and paid ACK per snapshot PASS. App verification A 6.542 s, B 5.557 s. Earlier 403 preserved as historical failure. Owner must keep independent vault copies. No historical archive or production restore claim. |
| Staging cleanup | External ACL empty verified; all three staging databases and three workers suspended and retained after evidence secured. No new permanent deletion. R2 uses disposable CI. |
| Release approval | GO recommendation only; final separate Owner execution decision, independent vault/production backup readiness, latency risk acceptance, planned maintenance window and approval of public admission still required. |

Apply the duration and hosting changes to the [existing acceptance criteria](https://github.com/mpb-ui/Manna-POS/blob/d3ff2e7dd9471e5cd50d8dc69843c494320093ac/docs/operations/production-readiness-matrix.md#required-checks-before-sign-off), and follow the [cutover and rollback runbook](production-cutover-runbook.md). Retain still-valid evidence; do not rerun the soak or physical UAT unless the candidate changes in an impacting way. Do not merge or change production before all blocking gates pass and Owner approval.
