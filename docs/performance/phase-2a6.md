# Phase 2A.6 — production readiness and controlled offline release

**14 December 2026.** Use the [current validation report](phase-2a6-owner.md) and [candidate manifest](../operations/phase-2a6-release.json). The technical history below records earlier builds and failed gates.

**Decision: No-Go for production.** The controlled application release, transaction fencing, authority switch and archive-only recovery passed in isolated PostgreSQL. Production readiness requires verified production scale, separate hard resource limits, external verified recovery, actual managed deployment and physical device checks, and a continuous 10-hour soak.

## Verified baseline and scope

The stack is based on PR #135 commit c9c32f04b1e71c3543d67a6441311f9c821fdf95. GitHub showed PRs #130–#135 open. Render Singapore reports one 512 MiB / 0.5 vCPU app, PostgreSQL 18 at 256 MiB / 0.1 vCPU and a 1 GB disk. Live and main were checked at 737e37de3d43af0f900a921d0a8160cd848422aa, with Auto Deploy enabled. The read-only connector returned empty external allowlist rejection before reaching application data. A hosted staging database and authorized internal shell path were not verified. The Render database dashboard reports 14% of its 1 GB disk used. Actual order totals, logical JSON size, per-table occupancy and asset contribution remain unknown. 20,000 is a reported business-history estimate.

The initial controlled runtime commit on the repository's Phase 2A.6 feature branch is 6727b857735cf45f852ba9761c59a2fa64b099db. The isolated rehearsal, including the guarded split daily-backup fix, ran at local code commit 78576a4b041df71c447dd722eb8db19f9961f731. The 10k and 25k report dirty flag also reflects separate documentation and benchmark-tool work. The exercised runtime and rehearsal paths stayed unchanged. Node.js 26.15.0, PostgreSQL 18.7, dependency lock SHA-256 a028253cf895fdcbac9c8a11834942d6eb1ef3ec3809f5951cfbaa2629853d61. The initial branch is immutable evidence for the pre-fix trial only. A read-only Git merge-tree simulation found 737e37d at the merge base with the tested local candidate and reported no conflicts. No branch was merged.

Owner granted conditional approval to continue Phase 2A.6. [PR #136](https://github.com/mpb-ui/Manna-POS/pull/136) is a dedicated draft stacked on #135. The automatic reviewer rejected publication of the draft query that processed application JSON. The Owner package uses only catalog metadata SQL and existing authorized aggregate sources. Production aggregate capacity remains Incomplete.

## Controlled runtime and lock discipline

Legacy remains the default. The controlled candidate validates database identity, physical layout, schema version, stored reconciliation and session role. Normal callers cannot update the release/authority schema or own its objects. The test separates legacy, split and private-validation roles. A claimed application_name cannot confer split privileges. Private validation binds loopback and still authenticates an Owner. API and Print Helper admission fails closed across process restarts. The database fence catches direct writers.

Public DML takes a shared advisory transaction lock or rejects during a transition, releasing any previously held business row locks. Admission/authority transitions wait for in-flight writers under the exclusive counterpart. Legacy journal guards are retired for the verified split write path. Existing stable SELECT and business row locking are retained. The split daily-backup path keeps its repeatable-read consistency and requires shared row locks on both control gates. A backup with a snapshot older than the closure rejects instead of reusing stale authorization. The coded guard is a candidate for managed staging, where TLS peer verification, managed roles, direct LISTEN connections and prior credential drain still need evidence.

## Offline and recovery measurements

Node and PostgreSQL ran on an isolated local cluster, with all credentials and transactions synthetic. Fixtures used seed 90127 and 96 active jobs. No separate memory/CPU limit was enforced. The app RSS sampling begins after runtime health. PostgreSQL filesystem allocation is sampled at 350 ms intervals on this cluster and includes retained WAL from earlier activity. Parent 4 GiB container evidence is reported separately. This does not establish production timing or full-service downtime.

| Orders | Legacy write before closure | Requested close to first public paid order | Snapshot | Backfill | Cutover | Restore V2 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1,096 | Committed and verified | 4.17 s | 0.41 s | 0.13 s | 0.75 s | 0.64 s |
| 10,096 | Committed and verified | 25.92 s | 4.25 s | 1.24 s | 7.30 s | 5.19 s |
| 25,096 | Existing legacy invoice verified | 65.05 s | 11.62 s | 3.51 s | 19.17 s | 12.99 s |

All scenarios create a bounded V1 final recovery point, switch legacy to split, keep public control closed through private authenticated validation and verify a first paid public order. The 25k scenario omits new pre-fence writes because prior legacy baseline writes caused PostgreSQL OOM at that scale. At 25k, 147 batches completed, local V2 archive generation took 6.68 s and the archive was about 93.4 MB. Observed PostgreSQL disk allocation peaked at about 892 MiB, individual retained WAL at 384 MiB and query temporary directory at 197 MiB. They cannot be added to total PGDATA. Sampled app and operator RSS reached about 551 MiB and 1,374 MiB, respectively.

At 10,096 orders, the 36-second scheduled mixed workload completed 54/54 requests with no unexpected failure or missed operations. Aggregate p50 74.7 ms and p95 379.5 ms describe the combined sample. Per-route p95/p99 and long-run headroom remain incomplete. Receipts, invoice uniqueness, stock, Deposit and permission assertions passed. Selected 25k and 100k parent proof remains available in [Phase 2A.5 evidence](phase-2a5.md).

Each historical V2 test removed the source database, restored into a fresh fixture from a local archive and verified an earlier payment. In the 25k run, one later order and payment were outside the snapshot. The later acknowledgement arrived 300 ms after archive publication in that fixture. This is the snapshot boundary observation. Actual managed recovery to a specific committed point has yet to be rehearsed.

## Independent archive and post-snapshot recovery

- The isolated S3 operator uses exact AWS SDK v3 client 3.1189.0, bounded encrypted segment transfers, create-only publication, manifest authentication and byte verification. The existing destination transaction and key rotation tests remain in use. The lock added 48 dependency entries and retained every existing package version. The dependency audit returned zero advisories. A single local cold import sample added about 19.6 MiB RSS and 6.2 MiB heap over 95 ms. The web runtime does not import the adapter.
- A 1,096-order synthetic fixture published 4,780,817 encrypted bytes in five pieces to the loopback protocol emulator in 64 ms including read-back. Download plus verified PostgreSQL restore took 930 ms in the continuation suite. The original local archive and source database were removed before restore. The recovered paid invoice reconciled. The later order and payment were outside the archive. Interrupted upload, 503 retry, missing or corrupt parts, rejected credentials, key authentication and immutable collision checks passed.
- Independent physical WAL replay restored the actual later paid order from a clean physical base and separately archived WAL after the source cluster was removed. PostgreSQL 18.7 reached the named restore point. Two in-boundary paid orders reconciled and a later paid order beyond the requested point was excluded. Measured local WAL replay startup was 126 ms. Verification of the two orders and boundary took 743 ms. The live Render Recovery page offers a three-day PITR window. The managed restore rehearsal, actual recovery lag and provider-independent retention remain open.
- Cloudflare read-only metadata verified that the existing manna-pos-staging bucket has r2.dev public access disabled and no enabled custom domains. Hosted S3 access and staging service bindings still require verification with the approved scoped credential. Production R2 has had no writes.

[Object storage runbook](../operations/backup-v2-object-storage-runbook.md) · [Local evidence](evidence/phase-2a6/continuation-local-evidence.zip)

## Guard comparison

On the same 1,096-order seed and 36-second schedule, the plain split and controlled split cases each completed 54/54 requests with zero failed or missed operations and matching reconciliation assertions. Aggregate p50/p95 were 59.9/102.7 ms for plain split and 65.4/102.8 ms for controlled split. There were two create, payment, stock, PIC and status samples per mode and one login and backup sample. These sizes cannot establish per-route p95 or safe production concurrency. The [machine-readable evidence](phase-2a6-evidence.json) retains per-route estimates and null percentiles where the sample is insufficient.

## Regression and resource validation

Targeted PostgreSQL tests exercised stale writers, separate roles, in-flight closure, stale snapshots, guarded backups and two app instances. Fallback commit 5aeafcbb5379ce57bbd40e0df5691c35d9ab23a3 includes the guarded daily-backup correction. Its separate checkout verified both paid orders after the authority switch. The same release-control suite used the fallback to create and settle an additional synthetic order. A managed deployable fallback digest still needs a staging rehearsal.

The continuation suite on Node.js 26.15.0 and PostgreSQL 18.7 recorded **611 passed, zero failed, 59 skipped**. The initial **609 passed, zero failed, 59 skipped** result and its raw logs are retained. Skips include browsers and Docker-only PostgreSQL service restart paths. The new WAL test verifies recovery to a named point on a different cluster. It does not exercise the original Docker restart assertions. [Initial raw evidence](evidence/phase-2a6/synthetic-review-evidence.zip) · [Continuation logs and skip details](evidence/phase-2a6/continuation-local-evidence.zip)

In the continuation rehearsal at 1,096 orders the close-to-first split payment window was 4.384 s, local restore was 0.660 s and the 36-second mixed run finished 54/54 with p50 59.50 ms and p95 99.76 ms. The paid orders, Deposit, cash, invoice uniqueness, permissions and stock checks passed. Sampled app RSS was about 284 MiB, operator RSS about 284 MiB, and PostgreSQL data directory about 103 MiB including 48 MiB WAL. These are local observations without independent caps. Rehearsal metadata marks the Phase 2A.6 working tree as changed because the isolated adapter and WAL drill were present locally during measurement.

The capacity workflow records separate cgroups for the public app, PostgreSQL and operator. The first Actions attempt failed validation before starting jobs because a service container context was declared at job scope. The workflow now evaluates it in the validation step. It samples physical allocation and temporary storage around migration as well as the mixed workload. This executor does not provide Docker or a cgroup mount. The GitHub-hosted six-hour job limit rules out one continuous ten-hour run there. Runtime measurement and a representative dataset on a verified ten-hour runner remain release gates. [PR checks](https://github.com/mpb-ui/Manna-POS/pull/136/checks) · [GitHub Actions limits](https://docs.github.com/en/actions/reference/limits)

## Verified cgroups and mixed workload

GitHub Actions ran the candidate at f17672869609ed452956eb3c245fdf55c866f833 on Ubuntu, Node.js 26.15.0 and PostgreSQL 18.7. The validation workload pinned separate CPU, memory and zero swap for the public app, PostgreSQL and operator. Each isolated test performed offline migration, authenticated private validation and 180 seconds of mixed operations with three backup requests. It completed 226 of 226 requests at about 1.26 requests/s in each profile. Financial, stock, inventory, permissions and required-operation assertions passed. This run qualifies the four synthetic profiles and leaves full-shift and production-equivalent capacity open.

| Synthetic orders | App / PostgreSQL memory caps, MiB | App steady / peak, MiB | PG peak, MiB | Operator peak, MiB | Mixed p50 / p95, ms | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1,096 | 512 / 256 | 160.47 / 168.65 | 246.57 | 159.32 | 101.17 / 402.90 | **Failed**. PostgreSQL peaked at 96.3% of its cap. |
| 1,096 | 512 / 1,024 | 159.18 / 169.39 | 257.62 | 182.12 | 72.30 / 199.49 | Passed |
| 10,096 | 1,024 / 2,048 | 204.75 / 273.27 | 765.98 | 462.30 | 46.21 / 156.83 | Passed |
| 25,096 | 2,048 / 4,096 | 310.13 / 413.09 | 1,450.01 | 823.90 | 78.57 / 622.81 | Passed |

The operator cap was 2,048 MiB and 1 vCPU throughout. App and PostgreSQL CPU limits were 0.5/0.1, 0.5/0.5, 1/1 and 1/1 vCPU in row order. Higher-memory rows with different CPU limits measure combined configuration effects. The current production-resource profile left just 9.43 MiB PostgreSQL headroom. The combined job failed the 80% gate. All four profiles recorded zero OOM events, zero restarts and zero missed or failed requests.

At 25,096 orders, PostgreSQL files peaked at 816.93 MiB during migration and 1,192.55 MiB across the run. The independently sampled WAL and query-temp peaks were 736.01 and 164.63 MiB. Those are already components of PGDATA and their peaks need not coincide. App warm startup was 1.272 s. Reports and backup took about 2.17 s and 2.15 s p50, respectively, with three samples each. Endpoint tail percentiles for sparse operations remain unqualified. GitHub host disk had no separate enforced quota and the isolated V2 external recovery gate is still open.

The same candidate's automated correctness job reported 613 passed, zero failed and 57 skipped. Both PostgreSQL restart tests ran in that job. GitHub security, Windows Chromium and macOS WebKit passed on the candidate. Hosted browser and Docker skips from local testing are retained in the test logs. The resource job matrix correctly shows the 256 MiB PostgreSQL profile as failed.

[Resource run and raw artifacts](https://github.com/mpb-ui/Manna-POS/actions/runs/49111348637) · [Aggregate metrics and artifact checksums](evidence/phase-2a6/resource-validation.json) · [Browser checks](https://github.com/mpb-ui/Manna-POS/actions/runs/49111354948) · [Security check](https://github.com/mpb-ui/Manna-POS/actions/runs/49111354961)

## Decision package

- Proposed capacity validation starts at Render-class app 1c-2g, PostgreSQL 1c-4g, 5 GB disk, and a separate 2 GiB/1 vCPU migration runner. The USD 81.50 monthly base is a list-price trial estimate. Current-equivalent scale, minimum disk, temporary infrastructure costs and rollback plans need validation. [Sizing and cost](../operations/production-infrastructure-sizing.md)
- Controlled offline is the proposed method. The estimated reservation is 30–60 minutes after 18.00 WITA or on Sunday, subject to Owner approval. The synthetic 65.05-second write-to-confirmation measurement is no promise of production downtime. [Cutover](../operations/production-cutover-runbook.md)
- Approval decisions remain separate for infrastructure, staging, independent backup, key custody, RPO/RTO, required physical hardware, PR integration, deployment configuration, maintenance schedule, production migration and deployment. The current production state remains protected.

[Readiness matrix](../operations/production-readiness-matrix.md) · [Release and fallback](../operations/split-storage-release-plan.md) · [Disaster recovery](../operations/disaster-recovery-plan.md) · [Ringkasan Owner](phase-2a6-owner.md) · [Owner approval package](../operations/phase-2a6-owner-approval.md)
