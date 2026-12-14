# Phase 2A.6 validation on 14 December 2026 WITA

Production stays **NO-GO**. [Run 49157661682](https://github.com/mpb-ui/Manna-POS/actions/runs/49157661682) tested a3f08f807057cbff04ece7d8676861421daa1936 after the legacy order history patch. The earlier failed memory result remains valid for the earlier build. The following commit 185b59a added only the isolated Render drill under docs/operations/pitr.

| Check | Result |
| --- | --- |
| Node 26.15 and PostgreSQL 18 | 617 passed, 0 failed, 57 skipped. Dependency audit found zero vulnerabilities. |
| Capped offline fixture | 25,096 orders, 96 jobs, 27,405 payments. All 17 stages passed. |
| Cgroup peaks | App 117.99 / 2,048 MiB across short-lived servers, PostgreSQL 2,559.61 / 4,096 MiB, operator 1,077.28 / 2,048 MiB. Cumulative high-water marks, zero reported OOM kills and zero PostgreSQL restarts. |
| Postgres disk | 900.68 MiB maximum sampled. No hard disk quota. |
| Interruption | 50.506 s to first public paid order. Separate fallback verified three orders. |
| Local Backup V2 | Restore took 9.060 s. One later order and payment outside the archive. This cannot establish zero loss. |

## Verify before using the runner

Download the original [artifact ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49157661682/artifacts/16694114660). Run the following command from this PR checkout. It checks the ZIP against the digest in the Actions log, compares the preserved reports byte for byte and checks the inner image archive and both OCI index entries.

~~~sh
bash docs/performance/evidence/phase-2a6/a3f08f8/verify.sh /path/to/phase-2a6-release-artifacts.zip
~~~

Use a separate clean checkout at the full tested SHA above for [the single continuous run](../../../../operations/phase-2a6-accelerated-release.md#single-10-hour-run). The script uses git HEAD as the Docker tag. Extract the verified ZIP outside that checkout. Keep the report outside it too. No soak result is implied by this offline run.

## Managed drill checkpoint

Only synthetic markers were written. Source manna136drill (dpg-dcffmp5g1s2s73aen8cg-a) and seed service srv-dcffngo473hc73ah8f70 are separate from the device fixture (srv-dcfflj0473hc73ah19c0 and dpg-dcffl5g473hc73ah01h0-a). The source verified three complete order, receipt and inventory groups. TLS 1.3 was negotiated but strict peer validation failed with DEPTH_ZERO_SELF_SIGNED_CERT. Keep verified TLS mandatory for managed release access.

| Event | UTC on 13 December 2026 |
| --- | --- |
| First and second commit acknowledgements | 20:11:15.347 and 20:11:15.350 |
| Recovery target rounded down to a whole second | 20:11:20 |
| Exclusion marker acknowledged | 20:12:25.398 |

Require exactly the first two groups on a separate restored target using the read-only verification mode. Record request, available and verified timestamps independently. The source log alone cannot establish a managed restore or business RPO/RTO. Remaining work includes production aggregates through an authorized internal read-only connection, managed validation, hosted recovery key controls, the single soak, physical UAT and explicit release approval. Preserve evidence and record actual temporary charges before closing the drill.
