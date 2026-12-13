# Phase 2A.5 — Database migration, Backup V2 and recovery

## Executive summary

[PR #135](https://github.com/mpb-ui/Manna-POS/pull/135) adds a synthetic-only legacy-to-split migration, checkpointed PostgreSQL change capture and replay, database writer fencing, compatible rollback, and verified segmented backup and restore. It stacks on PR #134 at `57213d67f2c8192bf66363055e1dc80ef65773a1`. PRs #130 through #134 remained open and unmerged at the branch check.

On PostgreSQL capped at 4 GiB and 1 vCPU, the online rehearsal passed at 10,096 orders. At 20,096 and 25,096 orders, the legacy workload failed before capture was enabled. A 25,096-order offline rehearsal completed with **34.04 seconds** from requesting the active writer fence to completing the first split order and payment. Backup V2 restored **100,096 orders** into a fresh split database, verified the destination, and started an authenticated runtime. Production migration and deployment remain **No-Go and not authorized**.

The engineering recommendation is **Go for the next isolated planning and readiness phase after Owner approval**, with offline cutover as the lead option. Production decisions require verified production scale, an independently durable recovery path and measured resource headroom.

## Environment and requested production audit

Read-only Render metadata observed on 13 December 2026 WITA showed Singapore, one Node web-service instance, 512 MiB RAM and 0.5 vCPU. Auto Deploy targets `main`. The last live commit observed was `737e37de3d43af0f900a921d0a8160cd848422aa`. PostgreSQL is major version 18, 256 MiB RAM and 0.1 vCPU with a 1 GB disk. Render refused the read-only PostgreSQL connection because the external allowlist was empty. Actual order counts, financial and operational history counts, JSON and physical state size, media composition and free disk stayed unverified. The roughly 20,000 transactions cited by Manna Print describe business history.

The [measured Actions run](https://github.com/mpb-ui/Manna-POS/actions/runs/49083898351) used candidate runtime and harness commit `03aab6b63f852c31540d8f1511d28c3ac7488901`, Node.js 26.15.0, PostgreSQL 18, 4 GiB for PostgreSQL and 1 vCPU. The benchmark runner and application had no separate hard memory cap. The fixture reused seed `90127`, 96 added active jobs and 100 materials, which is why a 25,000-history profile yielded 25,096 orders. Scenario types, source mode, timestamps, exact PostgreSQL versions, measurements and test skip names are in [machine-readable evidence](phase-2a5-evidence.json).

## Architecture and correctness

The canonical parts are the eight historical collections, the operational core, and table rows for revisions, barcode, security and notification state. PostgreSQL captures a repeatable-read before-image and watermark together. The writer guard holds a transaction lock while the committed sequence is incremented and changes are journaled. Replay verifies transaction grouping, fingerprints, before and after states, and advances the cursor with the shadow data. Pricing, tax, payment and stock rules are never re-evaluated during copying.

Final reconciliation under the legacy fence checks exact row payloads and order, individual ledger records and aggregate financial/inventory evidence. The database installs the indexed split records and switches authority in one transaction. Initial and final legacy before-images preserve the original JSONB. The guard protects out-of-band writers such as the security store, barcode use, notification outbox and background backups. The compatible Phase 2A.4 binary preserves later split writes when used on the same layout. See the [migration architecture](../architecture/split-storage-migration.md).

Backup V2 uses 1 MiB AEAD segments, an authenticated manifest and byte-bounded frame transfers. Large individual records are assembled in PostgreSQL. Restore verifies database rows after writing them, clears old sessions, disables old notification devices and puts pending notifications on recovery hold with their links intact. It retains authoritative events, revisions and barcodes. Prior backup bodies remain in their existing storage. Backup V1 retains its 100 MiB decompression limit and its normal legacy restore workflow. See the [format and recovery policy](../architecture/backup-v2.md).

## Migration and downtime

The write interruption column runs from requesting the first write fence to completing the first successful split order/payment cycle. Online runs exercise two cashier cycles per phase around snapshot, backfill and replay. Offline runs confirm a legacy read and stop writes before snapshot. Failed online tests ended in baseline legacy writes before capture. Times are seconds. RSS is sampled for the application process. PostgreSQL memory is sampled for its whole cgroup.

| Orders | Mode | Outcome | Snapshot | Backfill | Cutover transaction | Write interruption | PostgreSQL peak MiB | Application RSS MiB |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,096 | Online | Passed | 0.43 | 2.15 | 0.69 | 2.05 | 471.0 | 322.7 |
| 1,096 | Offline | Passed | 0.40 | 0.12 | 0.73 | 2.53 | 193.6 | 193.5 |
| 5,096 | Online | Passed | 2.31 | 10.40 | 3.78 | 7.45 | 1,838.9 | 379.8 |
| 10,096 | Online | Passed | 4.86 | 23.22 | 7.75 | 14.09 | 2,667.9 | 463.3 |
| 20,096 | Online | Failed, PostgreSQL OOM during legacy payment | — | — | — | — | 4,093.4 | 570.3 |
| 20,096 | Offline | Passed | 6.84 | 1.98 | 9.86 | 27.88 | 996.7 | 493.4 |
| 25,096 | Online | Failed, PostgreSQL OOM during legacy create | — | — | — | — | 4,096.0 | 671.9 |
| 25,096 | Offline | Passed | 8.31 | 2.38 | 12.27 | 34.04 | 1,276.2 | 582.0 |

At 25,096 offline, preflight took 5.48 s before maintenance and the database opened to the compatible split runtime 29.18 s after requesting the fence. The isolated split startup took 2.61 s and authenticated checks and the first committed cycle took 2.15 s. Backfill moved 74,768 canonical rows and 91.85 MB in 147 batches. These timings include the tested process transition. Real service routing, archive acquisition, staff validation and the actual recovery point can extend the maintenance window. A production interruption remains unverified. Legacy migration at 50,000 or 100,000 and exploratory 250,000 were not run. The split-native tests below cover large archives separately.

### Online overhead at 10,096 orders

Each position-column prepend can generate deltas for most shifted records. At this scale eight captured transactions produced 95,824 delta entries. The journal and concurrent shadow work increased WAL, temporary writes and write latency. Each phase has two samples per operation. p95 and representative concurrency capacity remain incomplete.

| Phase | Cart p50 ms | POS bootstrap p50 ms | Create p50 ms | Payment p50 ms | WAL MiB | Temporary writes MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Legacy baseline | 571.2 | 1,807.5 | 2,698.5 | 2,460.4 | 33.8 | 507.2 |
| Capture active | 725.6 | 1,660.6 | 4,509.7 | 4,415.0 | 94.9 | 1,424.5 |
| During backfill | 1,001.5 | 1,775.3 | 4,438.7 | 4,370.7 | 119.0 | 1,425.2 |
| During catch-up | 648.3 | 1,890.8 | 5,006.5 | 4,599.9 | 157.9 | 1,441.1 |

The benchmark completes 8 requests per online phase and validates the price and payment outcomes. No unexpected failures were observed in those four 10,096-order phases. One smoke-cycle sample on split storage recorded 92.6 ms create and 119.9 ms payment. That sample shows the path was operable after the switch. It cannot establish a workload latency distribution. Detailed mixed-workload baseline and soak evidence remain in [Phase 2A.4](phase-2a4.md).

## Backup and recovery at scale

| Split orders | Encrypted archive | Backup | Restore and destination checks | Runtime boot and smoke | PostgreSQL peak MiB | Runtime RSS MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50,096 | 196.0 MiB | 15.69 s | 26.16 s | 15.06 s | 1,621.0 | 998.2 |
| 100,096 | 387.1 MiB | 27.80 s | 52.63 s | 27.49 s | 3,079.0 | 2,037.8 |

Both cases passed canonical and destination verification and authenticated historical invoice and POS checks. No OOM or container restart was observed. Restore guards were tested with a wrong key, invalid manifest, missing and modified segments, interrupted publication, and repeat invocation. Integration tests also cover oversized multi-segment media and PO payloads, a positive Deposit balance, a committed payment and receipt, stock balances, barcode mappings and restricted permissions. The large synthetic history fixtures have zero Deposit activity. Their checks complement the nonzero test. Large archives are split-native and do not require reconstructing a single legacy JSONB document.

The 100,096-order case consumed about 696.2 MiB of restore WAL and grew the destination to about 381.8 MiB. The operation's separate PostgreSQL container and the uncapped app/CLI runner make this an observed synthetic profile. This is not a resource prescription for production.

## Resource and operational implications

- The 25,096-order offline database grew from 29.2 MiB before legacy startup to 351.9 MiB after verified cutover, with 338.0 MiB of cumulative WAL and 1,585.8 MiB of cumulative temporary writes. These are database growth and I/O statistics. PostgreSQL filesystem peak and WAL retention across a live backup policy still require a measured disk budget.
- The 25,096-order offline case used 42.0 CPU seconds in the measured PostgreSQL cgroup across setup and migration. Its sampled PostgreSQL peak was 1,276.2 MiB. The operator process peaked at 1,045.9 MiB, including fixture creation. The observed application RSS exceeded 512 MiB. Cgroup headroom for the application and steady memory during long operation remain unverified.
- The two online OOMs repeat the large legacy workload limitation. At 10,096 the ordinal journal added material overhead before any authority change. A controlled offline window is the stronger candidate at larger scale. Scheduled off-hours rehearsal can include maintenance routing and the full restoration/rollback sequence.
- The production PostgreSQL plan is below the memory reached by the passing offline rehearsals. The experiments identify 4 GiB / 1 vCPU as a tested PostgreSQL profile. They do not establish minimum resources, a Render upgrade plan or safe production capacity. Neither steady application memory nor physical disk headroom was confirmed against a production-equivalent dataset.

## Tests and failure injection

The [correctness job](https://github.com/mpb-ui/Manna-POS/actions/runs/49083898351/job/150984818672) passed 18 tests with zero skips, including 44 HTTP parity scenarios, two split runtimes, migration and runtime PostgreSQL restarts, transactional failure, fence during a committed writer, replay disconnect, altered/missing/duplicate delta, DDL cutover rollback, compatible fallback after new writes, and authenticated recovery checks. The separately run [POS security and regression workflow](https://github.com/mpb-ui/Manna-POS/actions/runs/49083898356) passed. The local repository suite passed 606 tests, with 59 environment-dependent skips and zero failures. Skip names are in the evidence file. Browser/desktop hardware coverage and Docker-only restart tests accounted for the local omissions. The Docker PostgreSQL tests ran with the correctness job.

The resource workflow remains red for its two intentionally preserved legacy OOM scenarios. Targeted benchmark latency percentiles, full-shift service, external object storage credentials and retries, crash cases including every publication sync boundary, independent point-in-time recovery and a real printer exercise remain outside the completed evidence. No production storage, deployment or load test was used.

## Rollback, recovery and decision

The same-data migration and compatible fallback preserved acknowledged synthetic commits. Backup V2 covers its authenticated snapshot. A site-wide failure after that point requires an independent WAL or transaction replay mechanism to meet a no-loss recovery objective. The recovery point, archive/key retention, live backup and rollback procedures, and false-success checks need Owner sign-off. Prefer an after-hours window after 18.00 WITA or on Sunday if a production cutover is approved in a later phase.

Follow the [migration runbook](../operations/database-migration-runbook.md) and the [rollback and recovery runbook](../operations/split-storage-recovery-runbook.md). Keep the maintenance boundary closed if authority, financial totals, stock, permissions or archive integrity cannot be verified.

| Decision | Status |
| --- | --- |
| Migration framework | Complete for synthetic rehearsal |
| Snapshot consistency | Pass |
| Incremental backfill | Pass |
| Change capture | Pass at tested scale through 10,096. High-scale online readiness incomplete. |
| Delta replay | Pass |
| Financial reconciliation | Pass on synthetic HTTP and snapshot checks |
| Inventory reconciliation | Pass on synthetic HTTP and snapshot checks |
| Cutover safety | Pass on the tested online and offline scenarios |
| Post-cutover rollback | Pass using the compatible Phase 2A.4 split runtime |
| Backup V2 | Pass on durable local storage at tested sizes |
| Backup V1 compatibility | Pass for legacy restore and subsequent split recovery |
| Disaster recovery | Pass through the verified archive snapshot on isolated PostgreSQL |
| Migration downtime | Measured for synthetic fixtures, unverified for production |
| Infrastructure sizing | Provisional |
| Phase 2A.6 readiness | Go for isolated readiness work after Owner review and approval |
| Production migration | No-Go, not authorized |
| Production deployment | No-Go, not authorized |

Raw measurements and logs are linked by artifact ID in [evidence](phase-2a5-evidence.json) and the [Actions run](https://github.com/mpb-ui/Manna-POS/actions/runs/49083898351). The checked-in evidence retains key results after artifact expiry. The [Owner report](phase-2a5-owner.md) summarizes what the findings mean for Manna Print.
