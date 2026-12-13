# Backup V2

The rehearsal format captures a consistent split PostgreSQL snapshot and restores only into an attested empty split database. The application backup scheduler and Backup V1 compatibility are independent of this CLI.

## Format and limits

| Component | Format |
| --- | --- |
| Archive identity | A random 128-bit archive ID, format `manna-pos-segmented-backup`, version 2, split layout 1 and a named 256-bit recovery key |
| Recovery point | Source revision generation, snapshot identifier, UTC timestamp and observed PostgreSQL LSN, with migration watermark and split-write count where available |
| Record stream | A four-byte header length, bounded JSON header, then the indicated UTF-8 JSONB bytes. The header holds domain, key, position, payload length and SHA-256. |
| Stored objects | Numbered segments with up to 1 MiB plaintext and one 16-byte authentication tag. Frames can cross multiple segments. |
| Archive descriptor | Authenticated manifest with ordered object sizes and hashes, record and byte totals, domain counts, canonical content digest, semantic reconciliation digest and aggregate backup provenance |
| Allocation limits | Up to 8 KiB per record header, 128 MiB per individual record, 65,536 segments and a 24 MiB manifest. The archive has no compression step. |

Individual core keys and historical rows are canonical records. PostgreSQL stages per-record bytes and streams large values in segments. The restore writes large fragments into a temporary table and assembles one bounded logical record inside PostgreSQL. Node.js never needs a complete oversized payload. This moves single-record assembly to PostgreSQL. A directory, attachment or other record beyond 128 MiB stops the rehearsal. Source and destination PostgreSQL still need memory and disk for staging, index checks and JSONB conversion.

## Authentication and keys

AES-256-GCM authenticates each segment. HKDF-SHA-256 uses an independent random salt per archive and distinct domains for the encryption and manifest keys. Nonces encode the segment number and are unique under the archive encryption key. Associated data binds the archive ID, version, segment index and byte length. The final manifest is independently authenticated with HMAC-SHA-256 before its descriptors are used. The reader checks segment hashes, authentication tags, per-record hashes and whole-stream completeness. Fixed, generated object names and bounded file reads keep archive metadata out of file path construction.

Supply the 32-byte key through the isolated process environment. A key ID identifies a key version. Future retention policy must keep every key required to decrypt retained archives and validate recovery after rotation. The repository has no production key integration.

## Durable publication

The filesystem rehearsal backend creates a private directory per archive and exclusively creates and synchronizes each segment. It writes a pending manifest, verifies the persisted objects and synchronizes the directories. The final manifest is linked into place atomically. Readers look for that final manifest. An interrupted upload may leave segments and a pending manifest that can be inspected by an operator. A retry uses a new archive ID. An uncertain publication acknowledgement can be resolved by rereading the authenticated archive.

The base branch has no Backup V2 object-store adapter. Cloudflare R2 integration remains on its separate review path. Any future object-store edition needs immutable object creation, a verified final manifest, retries, credential expiry and network-failure tests, retention and key recovery evidence.

## Recovery policy

| Domain | Recovery policy |
| --- | --- |
| Core, orders, payment data, Deposit, inventory and stock, catalog, users and role permissions, revisions and barcode data | Verify full canonical equality at the destination after rebuilding the existing split tables. |
| Security state and events | Preserve rate-limit state and security audit events. Clear sessions so users authenticate again. Revoked sessions stay unusable. |
| Notification devices and outbox | Preserve device and event relationships, disable devices tied to invalidated sessions, clear leases and move queued/sending events to `recovery_hold`. Delivered events retain their status. Approval events remain in the business state for owner reconciliation. |
| Existing migration backup images and daily backup archive objects | Retained on the in-place migration source and counted in authenticated archive manifest provenance as applicable. Recovery starts a new backup catalog. Keep prior archive objects under their existing retention. |

The fresh recovery target is fenced at allocation. It stays closed through authentication, complete staging and destination reconciliation. A failed restore rolls back the entire target transaction and can be restarted from the same archive. A successful retry of the same archive reports the prior restore. Restoring a different archive requires a new target. Only a compatible split runtime can write the restored database. Start it behind an application maintenance boundary and verify smoke tests before routing requests.

Backup V1 keeps its existing Scrypt/AES-GCM reader and 100 MiB decompression limit. V1 restores to a legacy runtime with the existing operator script and can then follow the isolated migration path. V2 requires a split-compatible reader. Committed writes newer than the V2 recovery point require separately verified retained WAL or transaction replay. A standalone archive supplies recovery only through its own snapshot.
