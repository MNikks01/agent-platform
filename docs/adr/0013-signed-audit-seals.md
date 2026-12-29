# 13. Audit seals are signed, and copied to storage that nobody can overwrite

Status: accepted, 28 December 2026. Extends [ADR 12](0012-sealed-audit-log.md), which decided against signatures.
[ADR 16](0016-separate-signer.md) moved signing and copying from the worker to a process of its own.
The owner asked for them, for outside storage and for separate rights to verify.

**Decision.** The worker signs the hash of each seal with an Ed25519 key that neither the database nor the API
has. It first checks that the seal fits its entries. Then it writes the seal with its entries to a bucket with object
lock in compliance mode. Until the lock ends, nobody can replace or delete the copy, the owner of the bucket
included. A separate program checks copies, the database, or both against each other. It needs the public key
only, and reads the database as `platform_auditor`, a role that can read audit logs and nothing else.

**What each part stops.** Someone with full rights in the database can compute all hashes again, but not the
signatures. Someone with the whole server has the signing key as well and could sign a forged log. The copies
stop that: they cannot be changed, and the worker never signs a seal that differs from its copy. Deleting the newest
entries shows only in a comparison with the copies.

**Alternatives.** Amazon's own client for S3 is large; one small library without dependencies signs the two
requests we need. A key service would keep the signing key off the server and is part of step 6c. A public
timestamp service would show when a seal was made, but publishes how active a workspace is.

**Consequences.** Both are optional, because an outside account is needed. The worker says at its start whether
they are on. A copy that cannot be written is tried again every ten seconds, and the failure is logged. Copies
outlive a deleted workspace until their lock ends, so the number of days is a decision about privacy too. After
a backup is restored, new entries take numbers that already have copies, so copies must go to a new folder
([runbook](../deployment.md)). Tested with a local server that speaks S3 and enforces the lock, not with Amazon.
