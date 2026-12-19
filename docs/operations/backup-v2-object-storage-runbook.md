# Backup V2 object storage rehearsal

**14 December 2026 · NO-GO.** The [current decision and blockers](../performance/phase-2a6-owner.md) and [release manifest](phase-2a6-release.json) supersede earlier checkpoints. The [staging object API restore](../performance/evidence/phase-2a6/r2-staging-rehearsal.json) passed and both object digests matched again. Verify scoped S3 access and independent key custody before activation.

Run against a disposable PostgreSQL cluster and a local S3 emulator first. The operator loads the AWS S3 SDK on demand. The web runtime and scheduled daily backups keep their existing paths. The object store holds the existing Archive V2 format under the archive ID. It receives the AES-GCM segments and HMAC-authenticated manifest. Segment objects are at most 1 MiB plus the authentication tag. The manifest has a separate 24 MiB format cap. Restore stages encrypted files on a private scratch mount, so reserve space for a complete archive alongside the restore database.

## Publish and restore

1. Capture from a split fixture using the existing Backup V2 rehearsal command. Record its archive ID and reported recovery point. Save the local archive directory while publication or verification is unresolved.
2. Set the existing isolated rehearsal flags and load the recovery key by its ID from secure storage. Set the explicit S3 settings in the operator process. Use region auto for R2. Keep the S3 credentials and archive encryption key in separate custody.

   - MANNA_PERF_ISOLATED=1 and MANNA_MIGRATION_REHEARSAL=1.
   - MANNA_REHEARSAL_KEY_ID and MANNA_REHEARSAL_ARCHIVE_KEY.
   - MANNA_REHEARSAL_S3_ENDPOINT and MANNA_REHEARSAL_S3_BUCKET.
   - MANNA_REHEARSAL_S3_ACCESS_KEY_ID and MANNA_REHEARSAL_S3_SECRET_ACCESS_KEY.
   - MANNA_REHEARSAL_S3_SESSION_TOKEN for session credentials when applicable.

3. Run the operator with a path to the already captured archive. A retry uses the same directory and archive ID.

   ~~~sh
   node scripts/backup-v2-object-storage.js publish /path/to/archive-id
   ~~~

   The segments use create-only writes and read-back verification. The manifest appears after the segments are verified. A duplicate object must match byte for byte. A collision with different bytes fails. A lost response can be retried with the same archive. Unpublished objects left by an interrupted attempt have no manifest. Any cleanup policy requires separate retention approval.

4. Restore to a new, attested recovery fixture using a dedicated loopback PostgreSQL connection. Supply that target through MANNA_REHEARSAL_DATABASE_URL and pass an existing private work directory if the default scratch mount is unsuitable.

   ~~~sh
   node scripts/backup-v2-object-storage.js restore ARCHIVE_ID /path/to/private-scratch
   ~~~

   The operator authenticates the manifest before downloading segments. Each encrypted object is bounded by its authenticated size and checksum. PostgreSQL commits only after the existing restore path reconciles the destination. The report must show destinationVerified on a new target. Review recovered sessions and the held notification outbox before admitting users. Reconcile acknowledged transactions against the chosen recovery point.

## Hosted verification evidence

The local emulator test passed interrupted upload, missing segment, corrupted bytes, overwrite refusal, retry, denied credentials, wrong recovery key and full restore after removing the source database and original local archive. Plan a hosted run against the dedicated R2 staging bucket only after confirming its bindings, location, access and intended use. The existing manna-pos-staging bucket has no active r2.dev or custom-domain access according to Cloudflare read-only metadata. Scoped S3 credentials and isolated application/database access for this run still require verification. Deliver credentials through the authorized secret channel and use the synthetic fixture, an isolated operator, an empty restore database and a separate key. Save only aggregate timings, archive size, verification status and reconciled record totals.

[Cloudflare conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/) · [Disaster recovery plan](disaster-recovery-plan.md)
