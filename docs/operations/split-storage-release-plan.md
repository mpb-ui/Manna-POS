# Split storage release and rollback

**NO-GO.** Use the [current manifest](phase-2a6-release.json) and [readiness checklist](production-readiness-matrix.md). Follow the [cutover procedure](production-cutover-runbook.md) only after staging validation and explicit Owner approval.

Keep writes fenced until authority is verified. Before reopening, the guarded rollback requires proof of zero split writes. After reopening, preserve the split database and use the pinned compatible fallback. Never replace acknowledged writes with an earlier snapshot. Preserve recovery material pending independent reconciliation and retention review.

## Compatibility and integration

Verify main and each stacked PR from #130 through #136 against the reviewed revisions. Exclude unrelated branches. Pause automatic deployment under the approved change plan and prevent intermediate versions from reaching production. Verify runtime files and the lockfile on the integrated checkout. A changed runtime needs a new validated image.

| Build | Legacy | Split |
| --- | --- | --- |
| Existing legacy binary | Retain until authority changes | Unsupported |
| Candidate | Check legacy compatibility before transition | Verify under controlled admission |
| Compatible fallback | Do not infer compatibility from a split test | Reconcile acknowledged writes on the same database |

Use Node 26.15.0 and a clean checkout for verification. Record commits and checksums. Follow the [disaster recovery plan](disaster-recovery-plan.md) if the database is unavailable.
