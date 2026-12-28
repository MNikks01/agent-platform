# Deployment and runbook

The platform runs on **one server with Docker** ([ADR 10](adr/0010-one-server.md)). No server has been
rented and nothing is deployed. Everything below has been rehearsed on a Mac with `deploy/rehearse.sh`,
and CI repeats that on each pull request. Not tried yet: a real server, a real domain and certificate,
real outgoing mail, and fetching the images from the registry.

## What is needed

- A Linux server with 4 GB of memory, 2 processor cores and 40 GB of disk. The limits in
  `deploy/compose.yml` add up to 3.5 GB; under the load of [the load tests](load-tests.md) the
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

`init` writes `/opt/platform/.env` with new random secrets. Fill in `SMTP_URL` and the keys you have, and
keep a copy of the file in a password manager. Then:

```bash
/opt/platform/platform.sh deploy v0.2.0
cp /opt/platform/cron /etc/cron.d/platform
```

Cron then checks every five minutes and backs up every night. Set `ALERT_URL` to a check at
[healthchecks.io](https://healthchecks.io) or something similar. It is called after every good check, so
silence is an alarm too: you also hear about a server that is gone.

## Update and go back

Merging into `main` publishes images under a version that never changes. `platform.sh deploy VERSION`
fetches them, backs up, migrates and starts them, and asks the site over HTTPS whether it works. If it
does not, the old version starts again. The site is away for some seconds, and runs in progress continue
on the new worker.

`platform.sh rollback` starts the previous version. The database keeps its newer shape, which the previous
version understands, because migrations only add. So go back by one version, not by several.

## Backups

`backups/` holds the last 14, encrypted for your key. **They are on the same disk as the database.** Copy
them somewhere else, for example nightly from another machine:

```bash
rsync --archive server:/opt/platform/backups/ platform-backups/
```

At most a day of work is lost. To restore, bring the key file to the server, and take it away afterwards:

```bash
/opt/platform/platform.sh restore backups/FILE.dump.age platform-backup.key
```

It decrypts first, asks, backs up what is there, and then replaces the database. On a new server: `init`,
put the old `.env` in place, `deploy` the same version, `restore`. Try this every few months.

## More workers for one agent

A worker takes the runs of every agent, up to `WORKER_CONCURRENCY` of each at once. To give one agent workers of
its own, start another worker from the same image with the same settings and, for example,
`WORKER_AGENTS=deep-research`. Several names are separated by commas. A wrong name stops the start. Every agent
needs at least one worker: without one its runs wait, and nothing else tells you. The setup for one server
starts one worker for all agents.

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

- **`ENCRYPTION_KEYS`:** put the new key in front of the old one, with a comma. Then save each connection
  again, and remove the old key.
- **`AUTH_SECRET`:** replacing it signs everyone out and makes every authenticator app setup unreadable.
- **`POSTGRES_PASSWORD`:** the database only reads it when it is created. Change it in the database first,
  with `alter role postgres password`. The migration sets `APP_DB_PASSWORD` by itself.
