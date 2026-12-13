# Production infrastructure sizing

The production-equivalent fixture and separately enforced resource profiles still need validation. Use these published prices and resource profiles for budgeting as of 13 December 2026 WITA.

| Scenario | Web | PostgreSQL 18 | Disk | Monthly | Annual | Delta per month |
| --- | --- | --- | --- | ---: | ---: | ---: |
| Recorded production | 0.5c-512mb, $7 | 0.1c-256mb, $6 | 1 GB, $0.30 | $13.30 | $159.60 | — |
| Provisional candidate | 1c-2g, $25 | 1c-4g, $55 | 5 GB, $1.50 | $81.50 | $978.00 | +$68.20 |
| Growth trial | 2c-4g, $85 | 2c-8g, $100 | 10 GB, $3 | $188.00 | $2,256.00 | +$174.70 |

Compute and disk estimates exclude workspace tier, taxes, traffic and storage beyond the bundled price assumptions. A Pro workspace adds the published $25/month where required. A staging footprint using the same candidate shape would add $81.50 monthly at full-time use before workspace costs. An isolated 2 GiB / 1 vCPU runner at $25/month-equivalent compute is about $0.034 per hour at 730 hours/month. Actual temporary runner and managed recovery costs are pending. [Render list pricing](https://render.com/pricing.md#compute)

Separate application, PostgreSQL and operator limits. Compare 512 MiB, 1 GiB and 2 GiB app profiles at the requested CPU levels. Compare 256 MiB, 1 GiB, 2 GiB and 4 GiB PostgreSQL profiles as the sample scale permits. Start the next large offline trial at 4 GiB PostgreSQL and 2 GiB operator with one CPU each. Resize only by evidence. Phase 2A.5 demonstrated an offline 25,096-order case at 4 GiB PostgreSQL and measured 1,276 MiB peak. Phase 2A.6 local rehearsals have no enforced hard limits. Representative headroom on the existing production plans remains unverified.

Require app steady memory ≤70%, app peak ≤80%, PG peak ≤80%, and sufficient measured operator headroom. Verify no OOM, unexpected restart, financial inconsistency or stock inconsistency. A continuous 10-hour run must meet the limits on the nominated profile. Measure actual concurrent disk occupancy, including before-images, shadow data, indexes, TOAST, backup staging, temp files and retained WAL. Leave 25% additional reserve as a planning assumption, round up to the next supported disk and budget a second recovery database separately. Do not add independent subdirectory peaks to total occupancy. Verified minimum disk and production annual growth are unknown. The estimate of 8,000 business transactions/year is a growth input only.

Render documentation supports compute changes independently of disk, a six-hour cooldown after disk increases, and no in-place disk reduction. Confirm eligible compute and operational impact with the account before planning a temporary upgrade. [Render storage and compute](https://render.com/docs/postgresql-creating-connecting.md)

Storage illustration for R2 Standard. Thirty archives of 93.4 MB synth data occupy about 2.8 GB and 30 of the prior 405.9 MB large restore fixture occupy about 12.2 GB. The shared allowance covers 10 GB-month, 1 million Class A and 10 million Class B operations. Published pricing changes from $0.015 to $0.0185/GB-month on the respective subscription dates. Account activity, archive volume, rotation and retention determine actual costs. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

## Monitoring

Alert at sustained 70% app/PG memory or disk, and escalate at 85%. Record the window and exact cgroup/filesystem source. Correlate CPU, p95, connection/lock activity, rising errors, worker restarts/OOM, retained WAL, delayed outbox, missing backups, verification age and SSE health. Hold the release on unexplained resource saturation or reconciliation errors. Configure production monitoring only under separate approval.
