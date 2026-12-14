# Phase 2A.6 production readiness matrix

**14 December 2026 · NO-GO.** The [current decision and blockers](../performance/phase-2a6-owner.md) and [release manifest](phase-2a6-release.json) supersede earlier checkpoints. The table below records historical acceptance criteria. Use the following snapshot for current gate status.

| Gate | Current result |
| --- | --- |
| Aggregate sizing | PASS, internal read-only counts and stored byte sizes |
| Capped migration, reconciliation, fallback, regression | PASS in isolation at a3f08f8 |
| Managed end-to-end cutover and rollback | BLOCKED by TLS, operator privileges and deployment proof |
| Independent R2 restore and synthetic key rotation | PASS for recorded fixture. Hosted credential isolation and custody BLOCKED |
| Managed PITR | Replay complete. BLOCKED at verified SQL reconciliation and service RPO/RTO |
| Continuous soak | BLOCKED by runner availability. Input preflight passed |
| Device UAT | Ready on synthetic legacy. Physical acceptance pending |
| Production release | BLOCKED by remaining gates and separate execution approval |

## Earlier assessment and acceptance criteria

| Gate | Acceptance criteria | Evidence and environment | Status | Severity | Remaining action and role |
| --- | --- | --- | --- | --- | --- |
| Production aggregate metadata | Bounded verified order and storage profile | Render API read-only. PostgreSQL allowlist rejected the probe | Incomplete | Blocker | Operator uses authorized read-only metadata and existing aggregate dashboards |
| Production capacity model | Current-equivalent and growth profiles proven | 1,096/10,096/25,096 synthetic profiles. No current-equivalent proof | Incomplete | Blocker | Engineering builds fixture from real aggregate counts |
| Application sizing | Steady ≤70%, peak ≤80%, no OOM | Capped test peak 413.09 MiB at 25,096 orders on 2 GiB. Full-shift validation open | Incomplete | Blocker | Engineering runs separate app cgroup |
| PostgreSQL sizing | Peak ≤80%, no OOM, adequate throughput | 256 MiB failed headroom at 1,096 orders. 4 GiB passed short 25,096 profile | Incomplete | Blocker | Engineering repeats controlled workload under hard limits |
| Peak disk occupancy | Verified simultaneous allocation and reserve on target | 1,192.55 MiB combined peak at 25,096 orders on isolated runner, with 816.93 MiB during migration | Incomplete | Blocker | Operator measures actual disk and target headroom |
| Operator sizing | Distinct verified hard resource limit | 823.90 MiB peak on independent 2 GiB cgroup during the 25,096 profile | Incomplete | Blocker | Benchmark separate operator cgroup |
| Deployable runtime | Exact controlled release validated on managed staging | Local PostgreSQL 18.7 and Node 26.15.0 startup, managed TLS and role setup unverified | Incomplete | Blocker | Deliver immutable CI artifact and prove staging |
| Secure storage activation | Verified role, identity, supported layout and closed incomplete target | Controlled local fixture passes invalid identity/layout/start and privilege tests | Incomplete for managed staging | Blocker | Verify least-privilege roles and TLS in managed staging |
| Writer fencing | Wait for in-flight writers, deny stale writers and policy changes | Synthetic two public instances, operator advisory fence, independent roles | Pass locally | Blocker for managed validation | Exercise actual staging route and background drain |
| Maintenance boundary | Deny public/authenticated/direct requests; private Owner control | Actual isolated HTTP, duplicate instance checks and protected DB writes | Pass locally | Blocker for managed validation | Verify staging proxy and service discovery |
| Offline migration | Full approved current-equivalent sequence under verified caps | 25,096 rehearsal 65.05 s with pre-fence writes omitted; payment tested end to end at 10,096 | Incomplete | Blocker | Repeat on nominated capped profile with full workflow |
| Financial reconciliation | Zero discrepancies across exact business values | Canonical verification, real synthetic checkout, receipts, Deposit and no duplicate IDs | Pass locally | Blocker for managed validation | Revalidate exact release artifact |
| Inventory reconciliation | Zero stock discrepancies | 10,096 order mixed stock and return assertions | Pass locally | Blocker for managed validation | Revalidate under full-shift workload |
| Permission integrity | No auth/role bypass or unauthorized data | Existing access assertions and controlled user/role checks | Pass locally | Blocker for managed validation | Repeat with nominated production compatibility artifact |
| Post-cutover rollback | Immutable fallback preserves later commits and backup behavior | Pinned fallback 5aeafcb includes the fix and verified same-data orders and payment | Incomplete | Blocker | Tag and test exact fallback with controls and backups |
| Backup V1 compatibility | Existing guard, readable verified V1 and restore | Synthetic fenced point and original legacy/then-split restore test | Pass locally | Blocker for managed validation | Use approved archive retention |
| Backup V2 restore | Complete independently verified destination | Emulator archive retrieved after both fixture and local archive removal. Fresh destination and receipt verified | Pass locally | Blocker for external validation | Validate independent object storage and restore with approved credentials |
| Independent durable recovery | Storage independent of database and runner | AWS SDK emulator passed. Staging bucket candidate found. Scoped credentials and deployed isolation unverified | Incomplete | Blocker | Validate authorized staging credential and restore after isolation check |
| Key management | Secure custody, rotation, old and rejected keys | Local key-rotation test and documented plan | Incomplete | Blocker | Owner approves and verifies actual key custody/access test |
| Post-snapshot gap | Verify alternate replay or explicitly accept measured RPO | Snapshot restore omitted one later paid order. Local PostgreSQL WAL replay recovered it | Incomplete | Blocker | Verify managed PITR and adopt measured recovery objectives |
| Continuous 10-hour soak | Continuous representative actual operations with separate limits | 180-second capped mixed workload. GitHub repository has no configured self-hosted runner | Incomplete | Blocker | Schedule one continuous run on authorized existing or separately approved runner |
| Full regression | Required exact-head automated/browser CI | Exact runtime Node/PostgreSQL 613/0/57, security and both browser jobs passed. Current production resource gate failed | Incomplete | Blocker | Review exact candidate Actions, platform checks and named skips |
| Physical device acceptance | Cashier Windows, ESC/POS and fallback, scanner sign-off | Owner-assisted test checklist prepared | Incomplete | Blocker | Owner and staff test authorized synthetic staging |
| Release integration | Confirm actual integration and artifact before deployment | PRs #130–#135 open, main verified common ancestor of local candidate in clean merge-tree simulation. Deploy integration untested | Incomplete | Blocker | Owner selects integration plan, engineering proves it in isolation |
| Auto Deploy safety | Verified plan to avoid schema/binary mismatch | Live Auto Deploy observed. Release sequence drafted | Incomplete | Blocker | Owner separately approves and tests deployment controls |
| Production runbook | Deterministic, fully proven managed execution | Safe synthetic commands and production checkpoints drafted | Incomplete | Blocker | Validate managed operator and actual environment |
| Owner approval | Separate approvals verified | Owner granted conditional development approval to open stacked PR #136 | Pending | Blocker | Owner confirms prior review and future actions individually |

[Migration runbook](production-cutover-runbook.md) · [Disaster recovery](disaster-recovery-plan.md) · [Infrastructure sizing](production-infrastructure-sizing.md) · [Physical acceptance](manna-pos-device-acceptance.md) · [Owner approval package](phase-2a6-owner-approval.md)
