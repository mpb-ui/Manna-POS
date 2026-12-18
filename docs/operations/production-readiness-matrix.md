# Phase 2A.6 readiness

**NO-GO.** The [manifest](phase-2a6-release.json) identifies the current release pair and remaining checks. Historical benchmark results are specific to their own revisions. Keep business data, hosting details and recovery measurements private.

| Check | Acceptance evidence |
| --- | --- |
| Candidate and fallback | [Isolated correctness and fallback](https://github.com/mpb-ui/Manna-POS/actions/runs/50191812511) |
| Registry | [Digest verification](https://github.com/mpb-ui/Manna-POS/actions/runs/50192227047) and independent deployer pull |
| Continuous test | [Single shift](phase-2a6-accelerated-release.md#single-10-hour-run) with no gaps or restarts |
| Recovery | [Recovery plan](disaster-recovery-plan.md) with reconciliation and agreed recovery objectives |
| Custody | [Backup procedure](backup-v2-object-storage-runbook.md) with independent recovery across key rotation |
| Managed rehearsal | [Cutover and fallback](production-cutover-runbook.md) under authenticated TLS |
| Device acceptance | Owner-signed scanner and printer results on isolated test data |
| Release | All checks complete and separate Owner execution approval |

## Required checks before sign-off

Keep the decision and evidence for each criterion in the private release record.

| Gate | Acceptance criterion |
| --- | --- |
| Production aggregate metadata | Bounded verified order and storage profile |
| Production capacity model | Current-equivalent and growth profiles proven |
| Application sizing | Steady ≤70%, peak ≤80%, no OOM |
| PostgreSQL sizing | Peak ≤80%, no OOM, adequate throughput |
| Peak disk occupancy | Verified simultaneous allocation and reserve on target |
| Operator sizing | Distinct verified hard resource limit |
| Deployable runtime | Exact controlled release validated on managed staging |
| Secure storage activation | Verified role, identity, supported layout and closed incomplete target |
| Writer fencing | Wait for in-flight writers, deny stale writers and policy changes |
| Maintenance boundary | Deny public/authenticated/direct requests, private Owner control |
| Offline migration | Full approved current-equivalent sequence under verified caps |
| Financial reconciliation | Zero discrepancies across exact business values |
| Inventory reconciliation | Zero stock discrepancies |
| Permission integrity | No auth/role bypass or unauthorized data |
| Post-cutover rollback | Immutable fallback preserves later commits and backup behavior |
| Backup V1 compatibility | Existing guard, readable verified V1 and restore |
| Backup V2 restore | Complete independently verified destination |
| Independent durable recovery | Storage independent of database and runner |
| Key management | Secure custody, rotation, old and rejected keys |
| Post-snapshot gap | Verify alternate replay or explicitly accept measured RPO |
| Continuous 10-hour soak | Continuous representative actual operations with separate limits |
| Full regression | Required current revision automated/browser CI |
| Physical device acceptance | Cashier Windows, ESC/POS and fallback, scanner sign-off |
| Release integration | Confirm actual integration and artifact before deployment |
| Auto Deploy safety | Verified plan to avoid schema/binary mismatch |
| Production runbook | Deterministic, fully proven managed execution |
| Owner approval | Separate approvals verified |
