# Phase 2A.6 — production readiness and controlled offline release

**Decision: No-Go for production.** The controlled application release, transaction fencing, authority switch and archive-only recovery passed in isolated PostgreSQL. Production readiness requires verified production scale, separate hard resource limits, external verified recovery, actual managed deployment and physical device checks, and a continuous 10-hour soak.

## Verified baseline and scope

The stack is based on PR #135 commit c9c32f04b1e71c3543d67a6441311f9c821fdf95. GitHub showed PRs #130–#135 open. Render Singapore reports one 512 MiB / 0.5 vCPU app, PostgreSQL 18 at 256 MiB / 0.1 vCPU and a 1 GB disk. Live and main were checked at 737e37de3d43af0f900a921d0a8160cd848422aa, with Auto Deploy enabled. The read-only connector returned empty external allowlist rejection before reaching application data. A hosted staging database and authorized internal shell path were not verified. All actual order totals, logical JSON size, relation occupancy, alias/media contribution and free production disk remain unknown. 20,000 is a reported business-history estimate.

The initial controlled runtime commit on the repository's Phase 2A.6 feature branch is 6727b857735cf45f852ba9761c59a2fa64b099db. The isolated rehearsal, including the guarded split daily-backup fix, ran at local code commit 78576a4b041df71c447dd722eb8db19f9961f731. The 10k and 25k report dirty flag also reflects separate documentation and benchmark-tool work. The exercised runtime and rehearsal paths stayed unchanged. Node.js 26.15.0, PostgreSQL 18.7, dependency lock SHA-256 a028253cf895fdcbac9c8a11834942d6eb1ef3ec3809f5951cfbaa2629853d61. The initial branch is immutable evidence for the pre-fix trial only. A read-only Git merge-tree simulation found 737e37d at the merge base with the tested local candidate and reported no conflicts. No branch was merged.

Automatic approval review rejected creating the stacked PR and installing the AWS S3 SDK because it interpreted the earlier Phase 2A.5 Owner-review gate as unresolved. GitHub returned no review of PR #135. The local patch preserves improvements, tests and documented gates pending the separate confirmation. This package does not contain an external object storage adapter or deployment.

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

Each V2 test removed the source database, restored into a fresh fixture from a local archive, verified an earlier payment and reported the absence of one later order/payment. In the 25k run, the later acknowledgement arrived 300 ms after the archive finished. This proves an archive-only recovery gap, not the production RPO. The local archive and database share the runner; no independent object store was qualified. Retained old keys, rotated keys, wrong keys and missing keys have isolated test coverage. Actual account PITR and external restore remain incomplete.

## Guard comparison

On the same 1,096-order seed and 36-second schedule, the plain split and controlled split cases each completed 54/54 requests with zero failed or missed operations and matching reconciliation assertions. Aggregate p50/p95 were 59.9/102.7 ms for plain split and 65.4/102.8 ms for controlled split. There were two create, payment, stock, PIC and status samples per mode and one login and backup sample. These sizes cannot establish per-route p95 or safe production concurrency. The [machine-readable evidence](phase-2a6-evidence.json) retains per-route estimates and null percentiles where the sample is insufficient.

## Regression and resource validation

Targeted local tests exercised stale writers, privileged policy rejection, in-flight closure, two app instances, controlled backup and stale repeatable-read snapshot rejection. The initial immutable fallback was tested on isolated split data; it predates the guarded daily-backup correction and is ineligible as a production recovery artifact. Existing Phase 2A.5 tests validate branch-independent V1, V2, rollback and failure controls. The local test suite recorded 609 passed, 0 failed and 59 skipped. Skips include environment-dependent browser checks and Docker PostgreSQL restart paths. The local test log and skip names are in the evidence package. Full exact-PR Actions and physical tests have not run.

The candidate capacity workflow and controlled benchmark support separate app/Pg/operator limits once authorized. The current executor has no Docker or cgroup mount. A GitHub-hosted job has a six-hour execution limit, and an authorized existing ten-hour capped runner could not be verified. The continuous 10-hour gate remains Incomplete. Parent shorter runs are retained as their measured durations. [GitHub Actions limits](https://docs.github.com/en/actions/reference/limits)

## Decision package

- Proposed capacity validation starts at Render-class app 1c-2g, PostgreSQL 1c-4g, 5 GB disk, and a separate 2 GiB/1 vCPU migration runner. The USD 81.50 monthly base is a list-price trial estimate. Current-equivalent scale, minimum disk, temporary infrastructure costs and rollback plans need validation. [Sizing and cost](../operations/production-infrastructure-sizing.md)
- Controlled offline is the proposed method. The estimated reservation is 30–60 minutes after 18.00 WITA or on Sunday, subject to Owner approval. The synthetic 65.05-second write-to-confirmation measurement is no promise of production downtime. [Cutover](../operations/production-cutover-runbook.md)
- Approval decisions remain separate for infrastructure, staging, independent backup, key custody, RPO/RTO, required physical hardware, PR integration, deployment configuration, maintenance schedule, production migration and deployment. The current production state remains protected.

[Readiness matrix](../operations/production-readiness-matrix.md) · [Release and fallback](../operations/split-storage-release-plan.md) · [Disaster recovery](../operations/disaster-recovery-plan.md) · [Ringkasan Owner](phase-2a6-owner.md)
