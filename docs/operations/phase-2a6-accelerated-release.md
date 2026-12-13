# Phase 2A.6 accelerated release

**Production decision NO-GO pending managed validation and Owner acceptance.** This plan uses one infrastructure profile and preserves the previous Phase 2A evidence.

## Nominated profile and capacity

| Component | Plan and limits | Estimated cost |
| --- | --- | --- |
| Web service | Render 1c-2g, 2 GiB and 1 vCPU | USD 25 per month |
| PostgreSQL | Render 1c-4g, 4 GiB and 1 vCPU | USD 55 per month |
| PostgreSQL disk | 5 GB at USD 0.30 per GB | USD 1.50 per month |
| Migration operator | Separate Linux cgroup, 2 GiB and 1 vCPU | Temporary runner |

USD 81.50 per month covers compute and disk. Workspace fees, taxes and archive charges are separate. A 16 GiB/8 vCPU Linux example at USD 0.14286 per hour costs about USD 1.71 for 12 hours. A separately approved, short-lived paid Render clone for PITR is additional and depends on provisioning duration and selected plan. Plan changes to PostgreSQL have downtime. Disk expansion is irreversible. [Render prices](https://render.com/pricing.md) · [Plan options](https://render.com/docs/compute-plans.md) · [Runner estimate](https://www.digitalocean.com/pricing/droplets)

The prior capped mixed benchmark passed with 25,096 synthetic histories and 96 active jobs. The highest observed PGDATA use was 1,192.55 MiB. This demonstrates that fixture and workload on the capped host. Counts, active-job distribution, App State size, attachments and stock activity of production are still needed. The external ACL remains closed. Use the internal authorized metadata-only connection and existing aggregate views. As a conservative planning margin, keep measured data and workload within roughly 80% of the demonstrated fixture dimensions before treating the selected run as representative. Apply the same margin to the disk estimate including rollback image, temp files and WAL. A count near 20,000 alone leaves other dimensions unanswered. [Owner metadata instructions](phase-2a6-owner-approval.md) · [Existing capacity evidence](../performance/evidence/phase-2a6/resource-validation.json)

## Candidate and immutable fallback

The current stack is linear in its executable trees. Review all refs against the saved snapshot before integration.

| PR | Verified branch tip before the accelerated changes |
| --- | --- |
| #130 | fce62571e8f1de1e604853a3d23bdacaca5f192b |
| #131 | 3a5432f8e89abc3f5f576a16adbf955491a87b81 |
| #132 | 11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd |
| #133 | 259350b0f6582c90cb12d16420ee44a19b17b1f4 |
| #134 | 57213d67f2c8192bf66363055e1dc80ef65773a1 |
| #135 | c9c32f04b1e71c3543d67a6441311f9c821fdf95 |
| #136 | 697a6fe753dee6c39f6bc0a790cf54780ee076be |

The isolated CI build records the candidate execution SHA, separate fallback source 5aeafcbb5379ce57bbd40e0df5691c35d9ab23a3, base digest, both image configuration digests and the SHA-256 of the saved Docker archive. The fallback installs its own locked runtime dependencies. The operator validates the exact downloaded image archive before the soak. For managed staging and a subsequent approved Render rollout, transfer the verified image through an approved private registry or verify the exact equivalent build, then pin its registry manifest digest. Preserve the fallback in advance and prove that it reads the split database after later committed writes. [Release CI](https://github.com/mpb-ui/Manna-POS/actions/workflows/phase-2a6-readiness.yml)

## Managed operator staging gate

Provision the operator and three dedicated runtime logins through the managed administrator in synthetic staging. Use the release role format manna26_[12 hex digits]_legacy, _split and _validation. Grant the operator ownership of the application database objects and its outbox sequence, plus database schema creation and temp storage as required. Grant the runtime logins database CONNECT and schema USAGE with no admin flags, memberships or CREATE privileges. Establish the existing legacy backup table and normalization markers with the validated legacy runtime. Retire the old writer credentials and stop unsolicited reconnects before transferring authority.

Supply MANNA_MANAGED_RELEASE=1, the approved MANNA_OPERATOR_TARGET as host[:port]/database, MANNA_OPERATOR_DATABASE_ID as the recorded release UUID, and MANNA_OPERATOR_DATABASE_URL through the existing secret channel. Supply PG_SSL_CA only when required for the approved CA chain. Check hostname and peer validation against the actual Render endpoint. Preserve the ACL and use the authorized network. Record TLS version and results without connection strings.

Run the managed operator on synthetic staging. The first command is read-only.

~~~sh
node scripts/operations/managed-release.js verify-tls
~~~

Under staging approval, enrol the three existing roles in legacy/split/validation order. Enrolment requires legacy layout, operator ownership and disconnected old writers. It starts with closed admission. The independent offline drill uses the steps in the [cutover runbook](production-cutover-runbook.md). A running notification lease blocks installation. Allow active work to drain and keep the surrounding service maintenance boundary in effect. Every subsequent operator connection checks the enrolled UUID, database OID and dedicated owner role. Test private, loopback-only validation and explicit reopening with authenticated synthetic orders. The hosted TLS, permissions and service transitions remain separate evidence from the disposable TLS test.

## Single 10-hour run

Use the scoped Linux runner, Docker, cgroup v2, systemd, 16 GiB RAM, at least 4 vCPU and 20 GB free disk. Use the full release artifact and exact tested checkout. Keep the runner free of unrelated workloads until the run ends.

~~~sh
npm ci
bash scripts/operations/run-release-soak.sh /path/to/verified-release-artifacts /path/to/soak.json
~~~

The runner checks the image checksum and posts one continuous 36,000-second workload on separate zero-swap app, PostgreSQL and operator cgroups. Save the outcome with the exact image IDs, OOM and restart counts, queue and latency metrics, WAL/disk peak and transaction reconciliation. Treat truncated or failed runs according to the existing readiness gates. An existing GitHub-hosted job is limited to six hours and the repository has no configured self-hosted runner. [GitHub limits](https://docs.github.com/en/actions/reference/limits)

## Future approved execution sequence

1. Freeze app and database changes and record the exact stack heads, image digests and required checks. Reserve **60 minutes after 18.00 WITA or on Sunday** as a planning window. Upgrade PostgreSQL compute and disk and web compute only under the future execution approval. Verify actual capacity, direct TLS, health, and legacy authority after the upgrade.
2. Before changing main, use the approved temporary Auto Deploy control and verify there is no queued deploy. Integrate the stack oldest to newest with each target verified and all reviewed trees preserved. A single approved fast-forward to the exact consolidated head also preserves the reviewed graph if repository rules permit it. Compare the final production source tree to the tested candidate. Hold development resumes and automatic deploy until the Owner approves the exact handover.
3. Preserve a verified independent pre-cutover recovery point, key custody and the exact fenced legacy before-image. Close ingress, stop old writers and wait for in-flight writes, backups and notification leases. Verify no unacknowledged authority changes. Execute offline install, snapshot, bounded backfill, replay, fence, cutover and reconciliation against the pinned target. Compare invoice, cash receipts, Deposit, inventory and revision evidence. Stop on a discrepancy or safety margin failure.
4. Keep public admission closed until private validation passes on the exact build. Validate opening under controlled staffing and record the first committed order and receipt. Open only after approvals and re-enable automatic deploy only after the release control plan is accepted.
5. Before a split commit, the pre-write rollback may restore the exact legacy before-image if its guard permits. After split commits, close admission, fence recovery and keep the verified split database attached to the immutable compatible image. Verify the already acknowledged transaction set before reopening. Use managed PITR or the independent archive only for an approved disaster, with its explicit recovery gap.

[Disaster recovery and RPO/RTO](disaster-recovery-plan.md) · [Owner review package](phase-2a6-owner-approval.md)
