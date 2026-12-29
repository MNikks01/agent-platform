# 12. The audit log is sealed in a chain

Status: accepted, 28 December 2026.

**Decision.** Every ten seconds a worker seals the new audit entries of each workspace. A seal holds a SHA-256
hash over the entries, its number and the hash of the seal before. Changing, adding or deleting a sealed entry
breaks its seal. The function that seals runs with the rights of the database's owner; the application can only
call it and read. The number and hash of the newest seal are its fingerprint. The worker writes each one to its
log, and the audit page shows it and compares one that somebody noted earlier.

**Alternatives.** Chaining each entry as it is written would make every change in a workspace wait for the one
before, and could deadlock transactions that write several entries. A signature with a key of the platform would
not help against someone who has the server, because the key is there too. Storage that nobody can overwrite,
such as S3 with object lock, is stronger, but needs an account that does not exist yet.

**Consequences.** Changes are noticed, not prevented. Someone with full rights in the database can compute all
seals again; only a fingerprint kept elsewhere shows that, so the worker's logs must leave the server. Entries
of the last seconds are not protected. Entries from before this change were sealed as they were found. After
restoring a backup, fingerprints that are newer than it no longer fit. A check reads the whole log of the
workspace. Deleting a workspace deletes its log and seals.
