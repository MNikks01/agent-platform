# 16. The audit log is signed by a process of its own

Status: accepted, 29 December 2026. Changes who signs in [ADR 13](0013-signed-audit-seals.md).

**Context.** The worker held every secret of the server: the keys of model providers, the key for connected
systems, the key that signs the audit log and the access to its copies. It also reads pages, files and answers
that strangers wrote. A hole in a library would have given away the means to sign a forged log.

**Decision.** `apps/worker/src/signer.ts` signs and copies. It runs from the same image, in a container without the
other secrets. It talks to the database and the bucket only, and listens only for its health check. The worker does not
read the settings for signing at all. Both seal, because sealing needs no secret and may happen twice.

**Consequences.** One more small container, with up to 256 MB. Without it entries are still sealed, but not signed or
copied, and `platform.sh check` says so. Both processes still use the same database role. So a hole in the worker still
lets somebody add entries, but not sign them or change sealed ones unnoticed. Whoever has the whole server has the key
too; only the copies help there.
