# Phase 2A.6 · Render staging and operations

On 18 December 2026 WITA the Owner replaced the ten-hour shift with one uninterrupted 7,200-second mixed workload on isolated Render staging plus seven days of intensive monitoring after cutover. This supersedes earlier duration and external host instructions, including references to a full shift in the [cutover runbook](production-cutover-runbook.md). No ten-hour result exists. A two-hour sample cannot exclude slower leaks or prove full-day stability.

## Acceptance

Use the pinned candidate, the existing synthetic fixture of 25,096 orders and the same workload cadence. Count only the mixed phase. Reject any interrupted or concatenated run. Require 400 payment, PIC and status slots each, complete extended coverage, zero failed requests, no missed slots and successful accounting, inventory and permission checks. Review CPU, RAM, latency, errors, database connections and restart history before acceptance. Compare three 40-minute memory windows and recovery. Provider samples may miss peaks. The workload result alone cannot establish resource acceptance.

## First seven days

Start 168 hours of observation at public admission. Review every five minutes during the first hour, every 30 minutes during the first trading day, three times daily on days 2–3 and twice daily on days 4–7. Keep alerts active overnight. Review backup verification, integrity, memory growth, latency, error rates and capacity daily. Escalate discrepancies immediately. Record day-seven results and obtain Owner review.

The [release checklist](production-readiness-matrix.md) and separate final approval remain required. The detailed procedures and evidence are held privately.
