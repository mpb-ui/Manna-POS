# Split storage release and rollback

**14 December 2026 · NO-GO.** The [current decision and blockers](../performance/phase-2a6-owner.md) and [release manifest](phase-2a6-release.json) supersede earlier checkpoints. The immutable candidate a3f08f8 and fallback 5aeafcb passed the capped local test. Follow the [current rollback sequence](production-cutover-runbook.md). The table below is historical.

| Verified branch or reference | Commit |
| --- | --- |
| Live and main | 737e37de3d43af0f900a921d0a8160cd848422aa |
| PR #130 | fce62571e8f1de1e604853a3d23bdacaca5f192b |
| PR #131 | 3a5432f8e89abc3f5f576a16adbf955491a87b81 |
| PR #132 | 11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd |
| PR #133 | 259350b0f6582c90cb12d16420ee44a19b17b1f4 |
| PR #134 | 57213d67f2c8192bf66363055e1dc80ef65773a1 |
| PR #135 and Phase 2A.6 base | c9c32f04b1e71c3543d67a6441311f9c821fdf95 |
| Initial controlled trial on Phase 2A.6 branch | 6727b857735cf45f852ba9761c59a2fa64b099db |

PRs #130–#135 remain open. The separate PR #89 media-storage branch at b99146d6745b8b5810b5ddb8aa94cbdb39c3486c is outside the stack. Live Render Auto Deploy is active from main. Multi-step merges could deploy intermediate binaries that do not support the selected authority.

Propose a consolidated review build that contains the verified stack, then a controlled compatibility release while legacy remains authoritative. Validate explicit roles and maintenance control before an offline switch. A direct consolidated switch offers fewer deployment transitions but skips compatibility observation. A coordinated stacked merge would require an independently verified hold on Auto Deploy. The integration and any Auto Deploy change require their own approvals.

| Build | Legacy | Split | Use |
| --- | --- | --- | --- |
| Current live | Recorded active | Unsupported | Legacy until controlled compatibility release |
| PR #135 | Synthetic verified | Synthetic verified | Phase 2A.5 rehearsal |
| Initial controlled trial | Isolated verified | Isolated order and payment verified | Trial fallback only. It predates the guarded daily-backup fix. |
| Current local candidate | Default legacy and explicit controlled legacy | Verified in controlled isolated tests | Managed endpoint and exact release artifact pending |
| Final fallback | Verify against selected layout | Same split protocol with separate immutable build | Must pass controlled operations, scheduled backups and rollback rehearsal |

Build with npm ci and Node 26.15.0 on a clean checkout, record the exact commit, package-lock digest, image/environment and artifact checksum. Production controls require MANNA_RELEASE_PROFILE=controlled, a provisioned database identity, authenticated dedicated DB role and selected MANNA_STORAGE_MODE. Keep legacy the default. The controlled profile verifies the managed endpoint TLS certificate, role privileges, actual layout and recorded reconciliation. Private validation binds loopback and requires Owner authentication. Deployability on Render needs a managed TLS and least-privilege test.

For a pre-cutover failure, maintain legacy authority and resume only a known checkpoint. During cutover, rely on verified atomic SQL rollback and retain the final recovery point. At CUTOVER_COMPLETE before reopen, only a fenced zero-write target may reverse to legacy. After reopen or any possible split commit, keep the split database and use the tested split-compatible fallback behind maintenance. Reconcile acknowledged orders and payments before reopening. A Render binary rollback never reverts the database. The current legacy-only production binary is ineligible as a post-cutover fallback.

[Production cutover](production-cutover-runbook.md) · [Disaster recovery](disaster-recovery-plan.md)
