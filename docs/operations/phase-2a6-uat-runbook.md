# Device acceptance addendum

For the physical acceptance step in the [release runbook](production-cutover-runbook.md), use the [Owner sign-off](manna-pos-device-acceptance.md). Reopen only the affected checks after a change directly affecting devices. All other prerequisites and stop conditions remain in effect. Do not infer permission to deploy.

## Using prior evidence

Retain the verified image pulls while both digests match the manifest. Use the [readiness matrix](production-readiness-matrix.md) to distinguish data reconciliation from timed service recovery. Require the managed rehearsal and both recovery objectives before scheduling production.
