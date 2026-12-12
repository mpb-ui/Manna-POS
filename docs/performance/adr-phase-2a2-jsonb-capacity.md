# ADR — Capacity of the Manna POS state document

**Status** Proposed for Owner review · **Scope** Phase 2A.2

## Decision to evaluate

Keep the bounded read and write paths as the candidate for review. Evaluate separating operational records from historical transactions in the same PostgreSQL database as a separate initiative. Keep application behavior and the current state format as the integration boundary until the Owner approves a migration plan.

## Evidence

- On 10.000 synthetic orders, Phase 2A.2 reduced peak application cgroup memory substantially under the 512 MiB limit. The extended workload still exceeded the 80% peak target and several write latency targets.
- The project board projection reduces SQL disk spill on reads. An isolated PostgreSQL 20.000-order mutation to one JSONB field generated about 17,1 MiB of WAL. The shared row lock still serializes every commit on the document.
- Two early core runs at 512 MiB missed create-order slots at 20.000. A later board-projection run completed 174 operations with about 103 MiB peak headroom. A separate 2 GiB and 2 vCPU run before that change also missed create slots. The spread matters more than a single passing run for release planning.
- The three-hour synthetic soak at 5.000 historical orders and 600 active orders completed 6.736 operations, with 144 reconciled orders and payments. Peak cgroup memory was 412,4 MiB at a 512 MiB limit. Payment and PIC p95 remained above target. The wider 20.000-order run failed both at 512 MiB and at 1 GiB. [Three-hour soak](https://github.com/mpb-ui/Manna-POS/actions/runs/48913022634) · [Growth limits](https://github.com/mpb-ui/Manna-POS/actions/runs/48818053197)
- Current production composition and scale remain unverified. A 100 MiB decompression guard prevents restoring documents larger than that bound through the existing version 1 archive path. [Readiness report](./phase-2a2.md) · [Synthetic PostgreSQL evidence](https://github.com/mpb-ui/Manna-POS/actions/runs/48815366916)

## Alternatives

| Option | Performance and memory | Correctness and integrity | Operations, rollback and cost |
| --- | --- | --- | --- |
| A. Continue the single JSONB document | Lower application memory through projection. History still drives scan, spill, rewrite and WAL growth. | The single lock is straightforward, with increasing dependency complexity for partial edits. | Lowest immediate implementation effort. Application rollback is straightforward. Resource increases may defer capacity problems. |
| B. Separate operational records and historical transactions in PostgreSQL | Smaller hot state and indexes for invoice, customer and date lookups. Archived payloads stay out of normal checkout. | Keep financial and stock changes atomic in PostgreSQL. Preserve invoice IDs, customer/Deposit references, approval, returns and audit for archived records. | Moderate migration effort. A resumable backfill, comparison reads and dual-format recovery reduce downtime. Rollback routing can precede removal of old data. |
| C. Migrate selected domains into relational tables incrementally | Indexed lookups and row-level concurrency by domain. Most flexibility for high history volumes. | Requires explicit keys, constraints, concurrency rules and cross-domain reconciliation. | Highest implementation and operational complexity. Rolling back after writes in both formats requires a verified recovery path. |

## Conditions before any migration

1. Measure aggregate production volume and top-level document composition through an authorized read-only channel.
2. Confirm the capacity target, identify records that remain editable after historical classification and validate invoice, cancellation, Deposit, refund and return semantics.
3. Prototype on synthetic PostgreSQL with workload parity. Record request p95, cgroup peak, lock waits, WAL, backup and restore, and use controlled failure injection.
4. Design a resumable backfill with row counts, canonical comparisons, immutable identifiers and transactional reconciliation. Rehearse rollback and restore before proposing a production cutover.
5. Present costs, downtime, monitoring and decision points to the Owner before requesting separate migration authorization.

Embedded image storage is a separate decision if production composition shows a meaningful Base64 contribution. Object storage can shrink payloads but does not remove the transaction dependency on the shared JSONB row.
