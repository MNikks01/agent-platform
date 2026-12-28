# 9. Connections to customers' own systems

Status: accepted, 27 December 2026

**Decision.** A workspace connects at most one system of each kind. Its sign-in details are encrypted with
AES-256-GCM from Node's own library, under a key from the environment, and bound to the workspace, the
kind and the address. The key setting is a list: the first key encrypts, all decrypt. The API and the
worker reach only public addresses, unless the operator names internal networks in
`INTEGRATION_NETWORKS`.

**Alternatives.** Leaving encryption to the database's disk would expose credentials to anyone who can run
a query or read a backup. A key service such as KMS is better for production, but there is no cloud account
to choose one for yet; it would replace the inside of `createSecretBox`. Letting each workspace allow its
own internal addresses would let any customer send this service into the operator's network.

**Consequences.** Losing the key means connecting everything again. After a key is replaced, old values
stay under the old key until they are saved again or an operator runs `platform.sh reseal`, so the old key has to
stay in the list until then.
Changing an address needs the secret again, which also stops someone from redirecting a stored secret to
a server of their own. Whoever manages a workspace can reach every host in the named networks with GET
requests, and learns whether it answered, but not what.
