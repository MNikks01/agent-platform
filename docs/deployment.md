# Deployment and runbook

The platform runs on **one server with Docker** ([ADR 10](adr/0010-one-server.md)). No server has been
rented and nothing is deployed. Everything below has been rehearsed on a Mac with `deploy/rehearse.sh`,
and CI repeats that on each pull request. Not tried yet: a real server, a real domain and certificate,
real outgoing mail, and fetching the images from the registry.

## What is needed

- A Linux server with 4 GB of memory, 2 processor cores and 40 GB of disk. The limits in
  `deploy/compose.yml` add up to 3.8 GB; under the load of [the load tests](load-tests.md) the
  services used about 0.5 GB.
- Docker, `curl`, `openssl` and `age` on it. The firewall opens ports 80 and 443, and SSH for you only.
- Two names, such as `app.example.com` and `api.example.com`, under one domain, with an A record each.
  Publish no AAAA record: Docker would show all IPv6 visitors as one address, and they would share one
  rate limit.
- A mail service with SMTP. People cannot verify their address without it.

## Install

On your own computer, make the backup key. The private half opens every backup, so it stays off the server.

```bash
age-keygen -o platform-backup.key
```

On the server, sign in to the registry with a token that may only read packages, copy `deploy/` to
`/opt/platform`, and then:

```bash
docker login ghcr.io
/opt/platform/platform.sh init app.example.com api.example.com age1...
```

`init` writes `/opt/platform/.env` with new random secrets. Fill in `SMTP_URL` and the keys you have, decide about
[copies of the audit log](#audit-log), and
keep a copy of the file in a password manager. Then:

```bash
/opt/platform/platform.sh deploy v0.5.0
cp /opt/platform/cron /etc/cron.d/platform
```

Cron then checks every five minutes and backs up every night. Set `ALERT_URL` to a check at
[healthchecks.io](https://healthchecks.io) or something similar. It is called after every good check, so
silence is an alarm too: you also hear about a server that is gone. Besides stopped containers it reports trouble that
a healthy-looking one can leave behind: runs that wait for 30 minutes or lost their worker, mail that is not sent, an
audit log that is not sealed, signed or copied, and backups that do not reach the bucket.

## A free test site at home

For trying the platform out with a few people, a computer at home is enough. It needs Docker, `age` and
[Tailscale](https://tailscale.com), which gives it a name, certificates and a way in, without a domain, an open port in
the router or a card. The site is away while the computer sleeps. Do not use the development setup for this: its
secrets are in this repository.

Build the images here, and use the computer's name in Tailscale twice, the second time with port 8443:

```bash
docker compose --profile app build
docker tag agent-platform-api agent-platform/api:test && docker tag agent-platform-web agent-platform/web:test
cp -R deploy ~/platform-test && cd ~/platform-test
./platform.sh init NAME.ts.net NAME.ts.net:8443 age1...
```

In `.env` set `FUNNEL=on`, `IMAGES=agent-platform`, `SMTP_URL`, and the rest as above. Set `DEFAULT_MODEL` to a model whose key
is there, or whoever starts an agent has to type one. Then:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8480
tailscale serve --bg --https=8443 http://127.0.0.1:8481
./platform.sh deploy test
```

So far only your own devices reach it. The same two commands with `funnel` instead of `serve` open it to **everybody on the
internet**, and anybody can sign up. `tailscale funnel reset` closes it again.

## A free server at Oracle Cloud

_Prepared on 30 December 2026. Not tried on a real server yet._

Oracle's [Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm) servers have ARM processors, 2 cores and
12 GB of memory in all. Oracle asks for a card to identify you. **It charges nothing as long as the account is not upgraded**, so never
choose "Upgrade" or "Pay As You Go". Oracle can change what is free, and halved it in 2026, so keep backups in another place.

First make a network with the wizard ("Create VCN with internet connectivity"), because a server can get a public IPv4 address
only in a public subnet that already exists. Then create the server in the home region with these values. Everything must carry
the label "Always Free-eligible".

- **Image and shape:** Ubuntu 24.04, `VM.Standard.A1.Flex` with 2 cores and 3 GB. Oracle may take back a server that uses less than a
  fifth of its processor, network and memory for a week, so do not take more memory than needed.
- **Boot volume:** the default size. All volumes together may have 200 GB.
- **Cloud-init script:** [`deploy/cloud-init.yml`](../deploy/cloud-init.yml). It installs what `platform.sh` needs.
- **SSH key:** the public half of a key of your own. "Out of host capacity" means sold out for now: try again later.

The site is reached through Tailscale, as at home, so no port has to be opened. The images in the registry are for Intel
processors. Bring your own from a computer with an ARM processor, such as a newer Mac:

```bash
docker save agent-platform/api:TAG agent-platform/web:TAG | gzip | ssh ubuntu@SERVER 'gunzip | docker load'
```

To move a site that exists, stop the old one first, so that it takes no more changes. Then copy `deploy/` and `.env` to
`/opt/platform`, give the server its own name in `APP_DOMAIN` and `API_DOMAIN`, start `tailscale serve` as above, `deploy` the same version
and `restore` the newest backup.

## Free hosting without a server

_Online at the three services since 31 December 2026. The sign-up mail and a run with live updates were not tried there yet._

For trying the platform out, without a card and without a computer that has to stay on. Why it looks like this is in
[ADR 21](adr/0021-one-container-on-a-free-host.md).

| Part                                 | Where  | Free limit on 31 December 2026                                                  |
| ------------------------------------ | ------ | ------------------------------------------------------------------------------- |
| Web app, passes `/api/v1` on         | Vercel | Personal use only. A call that is passed on may take 120 seconds                |
| API, worker, signer and Redis in one | Render | 512 MB, a tenth of a processor, 750 hours a month, sleeps 15 minutes after use  |
| PostgreSQL                           | Neon   | 1 GB, 5 GB of traffic and 100 compute hours a month, about 400 hours of running |

Without a card nobody can charge you: a service that reaches its limit stops until the next month.

**What to expect.** After a quiet quarter of an hour the server sleeps. The first request then took 31 to 35 seconds, and
before that Render can refuse requests for some seconds with an error 502. Pages ask again by themselves for about a minute; a form asks the person to try again. While Render sleeps nothing
happens: no scheduled check, no mail, and an alert from outside only wakes it. A run goes on while somebody has the page
open, and otherwise continues after the next visit. Redis starts empty each time, and the worker finds its work in PostgreSQL.
All visitors share one rate limit, because behind Vercel the API cannot tell their addresses apart.

1. **Neon:** a project with PostgreSQL 18 in Singapore. Take the connection string **without** "pooling", because migrations hold
   a lock for a whole session.
2. **Database:** choose a long random password for the role `platform_app`, and migrate from your own computer. The owner's
   connection string bypasses row-level security, so it never goes to Render.

   ```bash
   DATABASE_ADMIN_URL='postgresql://OWNER...' DATABASE_URL='postgresql://platform_app:PASSWORD@HOST/neondb?sslmode=verify-full' node packages/database/src/migrate.ts
   ```

3. **Render:** a web service from this repository, runtime Docker, region Singapore, plan Free, health check `/health/live`,
   deploying after CI has passed. Its settings are those of the API, the worker and the signer in
   [`deploy/compose.yml`](../deploy/compose.yml), with `VARIANT=free`, the `DATABASE_URL` from step 2, `DATABASE_POOL_SIZE=5` and
   `WORKER_CONCURRENCY=1`. `API_ORIGIN` and `WEB_ORIGIN` are both the address at Vercel. The free plan blocks the usual ports for
   mail, so `SMTP_URL` needs another one, such as 2465 at Resend. Paste only these settings, never the `.env` of your computer.
   In the log, Redis may warn once of a "SECURITY ATTACK" from 127.0.0.1. That is most likely Render looking for open ports: Redis
   closes the connection, needs a password and cannot be reached from outside.
4. **Vercel:** a project from this repository with the root directory `apps/web`, `BACKEND_ORIGIN` set to the address at Render, and
   `API_ORIGIN` to its own address. Vercel derives that address from the project's name; you can add another free one under
   Settings, Domains. Write both addresses with `https://`: a wrong one ends the build. Deploy again after changing a setting.

Migrate before each version that has new migrations, because Render's free plan cannot do it. Back up from your own computer:

```bash
docker run --rm postgres:18 pg_dump --format=custom 'postgresql://OWNER...' | age --recipient age1... > platform.dump.age
```

## Update and go back

Merging into `main` publishes images under a version that never changes. `platform.sh deploy VERSION`
fetches them, backs up, migrates and starts them, and asks the site over HTTPS whether it works. If it
does not, the old version starts again. The site is away for some seconds, and runs in progress continue
on the new worker. Runs of an agent whose version changes cannot continue. `deploy` says how many there are and waits ten
seconds, so that you can stop and wait for them. Before that it says how many runs are open, how many approvals wait for a
person, and how many calls to models have no known cost yet. An approval stays valid until its own time limit.

`platform.sh rollback` starts the previous version. The database keeps its newer shape, which the previous
version understands, because migrations only add. So go back by one version, not by several.

## Backups

`backups/` holds the last 14, encrypted for your key. **They are on the same disk as the database.** So create a bucket at
a provider that supports the S3 protocol, best in an account of its own, and set the `BACKUP_BUCKET_` settings. Every
backup is then copied there, and `check` reports when that stops. Give the platform a key that may only put and get
objects, not delete them, and let a rule of the bucket remove old copies. One copy can have at most 5 GB.

Without a bucket, copy them nightly from another machine:

```bash
rsync --archive server:/opt/platform/backups/ platform-backups/
```

To restore, bring the key file to the server, and take it away afterwards:

```bash
/opt/platform/platform.sh restore backups/FILE.dump.age platform-backup.key
```

It decrypts first, asks, backs up what is there, and then replaces the database. On a new server: `init`,
put the old `.env` in place, `deploy` the same version, bring the newest backup back with `platform.sh fetch NAME`, whose
name the console of the bucket shows, and `restore`. Try this every month, with the newest backup of the real bucket.

**What to expect.** At most a day of work is lost, because backups are made at night and before each update. For less,
run `platform.sh backup` more often in the cron file. The aim is to be back within an hour of having a new server.
`deploy/rehearse.sh` deletes everything, brings the backup back from a bucket, restores it, and checks that a person can sign
in, that a finished run is there and that the audit log verifies. CI does this on each pull request and once a week, and prints
how long it took. A real database is larger, and a new server and new DNS records take longer than the restore itself, so
write down the time of your own monthly try.

| Needed to come back        | Where it must be                                  | Without it                               |
| -------------------------- | ------------------------------------------------- | ---------------------------------------- |
| The newest backup          | In the bucket, not only on the server             | The data is gone                         |
| `platform-backup.key`      | With you, in two places, never on the server      | No backup can be opened                  |
| `.env`                     | In a password manager, renewed after every change | Connections, authenticator apps are lost |
| Public half of signing key | On the machine that verifies                      | Old signatures cannot be checked         |

If the audit log is copied to a bucket, restoring needs two more steps, because new entries would take numbers that
already have copies. Add a new folder to the end of `AUDIT_ARCHIVE_URL`, such as `/after-2027-01-31`, and
`deploy` the same version. Then have everything copied again:

```bash
docker exec --interactive "$(docker ps --quiet --filter name=postgres)" psql -U postgres platform -c 'update audit_seal set archived_at = null'
```

## Audit log

The service `signer` signs and copies the log. Only it gets the key and the access to the bucket. Versions up to v0.3.0
do not have it, so going back to one of them also needs the `deploy/` folder of that version.

`init` creates `AUDIT_SIGNING_KEY`. On a server that was set up earlier, add one to `.env`:

```bash
openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A
```

Keep the public half on another machine. This prints it:

```bash
sed -n 's/^AUDIT_SIGNING_KEY=//p' .env | openssl base64 -d -A | openssl pkey -inform DER -pubout
```

**What can be shown, and what not.** Three things are often mixed up:

- _Changes can be noticed:_ every seal holds a fingerprint of its entries and of the seal before it. This works without
  any setting, but only against someone who does not compute the fingerprints again.
- _Changes are hard to make:_ the platform's database role cannot change or delete entries, and the signing key is only in
  the signer. The owner of the database and whoever has the whole server stand above both.
- _Someone else can check:_ copies in a bucket with object lock, in an account that the people who run the server cannot
  use, compared every day on another machine. Only this shows what the operator changed. **It is off until you set it up.**

None of this makes the log unchangeable. It cannot show an entry that was never written, or what happened after the newest
copy, and the account of the bucket can still be closed by its owner.

To replace the signing key, first keep its public half, then put a new key into `.env` and `deploy` the same version. Old
seals stay valid with the old public half. If the key has leaked, trust only seals whose copies are older than the leak.

**Signatures do not protect against whoever runs the server.** That person can remove entries and have the rest sealed and
signed again. Only copies elsewhere show it. So `deploy` refuses to start without them, unless `.env` says
`AUDIT_ARCHIVE=off`. The audit page says how many seals have a copy.

For copies that nobody can change, create a bucket with object lock at a provider that supports the S3
protocol, best in an account that the people who run the server cannot use. Give the platform a key that may only
`s3:PutObject`, `s3:PutObjectRetention` and `s3:GetObject`. Then set the `AUDIT_ARCHIVE_` settings and `deploy`.
**Copies cannot be deleted for `AUDIT_ARCHIVE_DAYS`, not even by you, and you pay for them until then.** They
hold names, addresses and actions of people, also of deleted workspaces.

On Backblaze B2, a key made on the website for one bucket cannot lock files. Make it with the `b2` tool:

```bash
b2 key create --bucket BUCKET platform-audit listBuckets,listFiles,readFiles,writeFiles,readFileRetentions,writeFileRetentions
```

B2 also cannot refuse to write over a file that exists. The platform looks first, but someone with the key could still
add a newer version, which a download then shows instead of the first one. The first one stays until its lock ends. So
check there as well that no file has a second version or was hidden. This must print `0`:

```bash
aws s3api list-object-versions --bucket BUCKET --endpoint-url https://ENDPOINT --query 'length([Versions[?!IsLatest], DeleteMarkers][][])'
```

To verify, download the copies, for example with `aws s3 sync`, and give the reading role a password as the owner
of the database: `alter role platform_auditor login password '...'`. Then, on a machine with this repository:

```bash
AUDITOR_DATABASE_URL=postgres://platform_auditor:...@.../platform node packages/database/src/verify-audit.ts --key public.pem --database copies/
```

It names every seal that is wrong, and every entry or seal that has waited for an hour, and fails if there is one. Run it
every day on a machine that is not the server, through an SSH tunnel to the database, and let it call an alarm service only
when it succeeds, so that silence is an alarm:

```bash
aws s3 sync s3://BUCKET copies/ && node packages/database/src/verify-audit.ts --key public.pem --database copies/ && curl --fail ALERT_ADDRESS
```

Without `--database` it checks the copies alone.
After replacing the signing key, give `--key` once for each public key. Take the password away again with
`alter role platform_auditor nologin password null`.

## More workers for one agent

A worker takes the runs of every agent, up to `WORKER_CONCURRENCY` of each at once. To give one agent workers of
its own, start another worker from the same image with the same settings and, for example,
`WORKER_AGENTS=deep-research`. Several names are separated by commas. A wrong name stops the start. Every agent
needs at least one worker: without one its runs wait, and nothing else tells you. The setup for one server
starts one worker for all agents.

## Metrics

With `OTEL_EXPORTER_OTLP_ENDPOINT` set, both services send metrics and traces. None of them carries an id of a run, a person or
a workspace.

| Metric                                                         | Tells                                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `redis.available`                                              | 0 while Redis does not answer                                                       |
| `redis.calls.duration`, `redis.calls.failed`                   | How slow it is, and how often it fails (`asked`: whether it was asked at all)       |
| `limits.degraded`                                              | Requests that were counted in the API itself (`local`) or turned away (`refused`)   |
| `agent.notification.failed`                                    | Workers or pages that hear later of a change, from recovery or a timer              |
| `agent.executions.open`, `agent.executions.oldest`             | Runs by status, and the age of the oldest. Take the highest over the workers        |
| `agent.queue.depth`                                            | Jobs by agent                                                                       |
| `agent.recovery.runs`                                          | Lost or expired runs, by outcome. `failed` ones rest from 5 seconds up to 5 minutes |
| `agent.lease.lost`                                             | A worker found that another one has its run                                         |
| `agent.execution.active_time`, `agent.model.*`, `agent.tool.*` | Work, models and tools                                                              |

**Limits without Redis are weaker.** Each API process then counts alone and from zero, so a client can get as many times the
limit as there are processes, and once more when Redis is back. Signing in and other sensitive routes do not count alone: they
answer 503 until Redis is back.

## When something is wrong

Start with `platform.sh check`. It names what is broken. Logs:

```bash
cd /opt/platform && docker compose --project-name platform logs --tail 100 api worker
```

| Sign                                | Likely cause                                        | Do                                                                                          |
| ----------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `api` or `worker` keeps restarting  | A setting is missing or wrong; its log names it     | Correct `.env`, then `deploy` the same version                                              |
| The site does not answer over HTTPS | DNS, the firewall, or no certificate                | Read the log of `caddy`; ports 80 and 443 must be open                                      |
| Runs stay queued                    | The worker is down or busy, or none runs that agent | Look at its log; raise `WORKER_CONCURRENCY`; check `WORKER_AGENTS`. No accepted run is lost |
| Runs fail with a code MODEL_…       | No key, a rejected key, or no credit                | The run says which. Correct it, then `deploy` the same version                              |
| No mail arrives                     | The mail service refuses                            | The worker's log says why. Mail is retried eight times                                      |
| The disk is nearly full             | Old images                                          | `docker image prune --all --filter until=720h`                                              |
| A secret has leaked                 |                                                     | Replace it in `.env` and `deploy` the same version. See below for two of them               |

- **`ENCRYPTION_KEYS`:** put the new key in front of the old one, with a comma, and `deploy` the same version. Then
  `platform.sh reseal` encrypts every connection with it and says whether the old key can go. Keep the old key
  with the backups from before, which still need it. If a key has leaked, replace the credentials themselves too.
- **`AUTH_SECRET`:** replacing it signs everyone out and makes every authenticator app setup unreadable.
- **`POSTGRES_PASSWORD`:** the database only reads it when it is created. Change it in the database first,
  with `alter role postgres password`. The migration sets `APP_DB_PASSWORD` by itself.
