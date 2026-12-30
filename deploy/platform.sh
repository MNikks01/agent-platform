#!/usr/bin/env bash
# Runs the platform on one server. Needs docker, curl, openssl and age. See docs/deployment.md.
set -euo pipefail
cd "$(dirname "$0")"

KEEP_BACKUPS=${KEEP_BACKUPS:-14}
usage() {
  cat >&2 <<'TEXT'
platform.sh init APP_DOMAIN API_DOMAIN BACKUP_KEY   writes .env with new secrets
platform.sh deploy VERSION                          backs up, migrates, starts; returns to the old version on failure
platform.sh rollback                                starts the version before this one
platform.sh backup                                  writes an encrypted copy of the database, and one to the bucket if set
platform.sh fetch NAME                              brings a backup back from the bucket
platform.sh restore FILE KEY_FILE                   replaces the database with a backup
platform.sh reseal                                  encrypts connections with the first of ENCRYPTION_KEYS
platform.sh check                                   looks for trouble; reports to ALERT_URL if that is set
TEXT
  exit 2
}
say() { echo "platform: $*"; }
fail() { say "$*" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" .env | tail -1; }
current() { cat .version 2>/dev/null || true; }
compose() {
  local files=(-f compose.yml)
  [ "$(setting FUNNEL)" != on ] || files+=(-f compose.funnel.yml)
  VERSION=${VERSION:-$(current)} docker compose --env-file .env "${files[@]}" "$@"
}
psql() { compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
is_ready() {
  # Without Redis the API answers "degraded". It keeps working, but it is not what a deployment should end with.
  [[ $(curl --silent --fail --max-time 10 "https://$(setting API_DOMAIN)/health/ready") == *'"status":"ok"'* ]] &&
    curl --silent --fail --max-time 10 --output /dev/null "https://$(setting APP_DOMAIN)/sign-in"
}

init() {
  [ $# -eq 3 ] || usage
  [ ! -e .env ] || fail '.env exists. Its secrets protect the data, so it is not replaced'
  case $3 in age1*) ;; *) fail 'BACKUP_KEY must be a public key from age-keygen (age1...)' ;; esac
  (
    umask 077
    cat >.env <<TEXT
# Secrets of this server. Keep a copy somewhere safe: without ENCRYPTION_KEYS a restored backup cannot
# open the connected systems.
APP_DOMAIN=$1
API_DOMAIN=$2
IMAGES=ghcr.io/mnikks01/agent-platform
POSTGRES_PASSWORD=$(openssl rand -hex 24)
APP_DB_PASSWORD=$(openssl rand -hex 24)
REDIS_PASSWORD=$(openssl rand -hex 24)
AUTH_SECRET=$(openssl rand -hex 32)
ENCRYPTION_KEYS=$(openssl rand -base64 32)
# Signs the seals of the audit log. Keep the public half elsewhere, see docs/deployment.md.
AUDIT_SIGNING_KEY=$(openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A)
# Public half of the backup key. The private half must not be on this server.
BACKUP_KEY=$3
# A bucket for copies of the backups, as https://<host>/<bucket>. Without it they are only on this disk.
BACKUP_BUCKET_URL=
BACKUP_BUCKET_REGION=us-east-1
BACKUP_BUCKET_ACCESS_KEY_ID=
BACKUP_BUCKET_SECRET_ACCESS_KEY=

# Fill these in.
SMTP_URL=
MAIL_FROM="Agent Platform <no-reply@$1>"
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
OPENROUTER_API_KEY=
# Free, for tests: they may keep what they are sent.
NVIDIA_API_KEY=
GEMINI_API_KEY=
# Suggested when somebody starts an agent. Name one that has a key above.
DEFAULT_MODEL=anthropic/claude-sonnet-5-6
# Prices of further models: <provider>/<model>=<dollars per million tokens in>:<out>, with commas.
MODEL_PRICES=
TAVILY_API_KEY=
# One sandbox service: E2B, or all three of Vercel.
E2B_API_KEY=
VERCEL_SANDBOX_TOKEN=
VERCEL_SANDBOX_TEAM_ID=
VERCEL_SANDBOX_PROJECT_ID=
# A bucket with object lock, for copies of the audit log that nobody can change. Without one, whoever runs
# this server can rewrite the log unnoticed. If you accept that, write AUDIT_ARCHIVE=off.
AUDIT_ARCHIVE=required
AUDIT_ARCHIVE_URL=
AUDIT_ARCHIVE_REGION=us-east-1
AUDIT_ARCHIVE_ACCESS_KEY_ID=
AUDIT_ARCHIVE_SECRET_ACCESS_KEY=
AUDIT_ARCHIVE_DAYS=365
# "on" for a test site behind Tailscale instead of a server with its own address, see docs/deployment.md.
FUNNEL=off
# Called after each good check, and with /fail added after a bad one (healthchecks.io understands this).
ALERT_URL=
TEXT
  )
  say 'wrote .env. Set SMTP_URL, then deploy'
}

backup() {
  mkdir -p backups && chmod 700 backups
  local file
  file="backups/$(date -u +%Y%m%dT%H%M%SZ)-$(current).dump.age"
  # Written under another name first, so that a broken copy never looks like a good one.
  compose exec -T postgres pg_dump -U postgres -Fc platform |
    age -r "$(setting BACKUP_KEY)" >"$file.partial"
  mv "$file.partial" "$file"
  find backups -name '*.dump.age' | sort -r | tail -n "+$((KEEP_BACKUPS + 1))" | while read -r old; do
    rm -- "$old"
  done
  say "wrote $file"
  [ -n "$(setting BACKUP_BUCKET_URL)" ] || return 0
  # Without the copy the backup is still good, so this must not stop a deployment. `check` tells.
  if bucket --upload-file "$file" "$(setting BACKUP_BUCKET_URL)/$(basename "$file")" >/dev/null; then
    touch backups/.copied
    say 'copied it to the bucket'
  else
    say 'could not copy it to the bucket' >&2
  fi
}

# The key goes through standard input, because everybody on the server can read the arguments of a command.
bucket() {
  printf 'user = "%s:%s"\n' "$(setting BACKUP_BUCKET_ACCESS_KEY_ID)" "$(setting BACKUP_BUCKET_SECRET_ACCESS_KEY)" |
    curl --config - --silent --show-error --fail --max-time 3600 \
      --aws-sigv4 "aws:amz:$(setting BACKUP_BUCKET_REGION):s3" "$@"
}

fetch() {
  [ $# -eq 1 ] || usage
  local name
  name=$(basename "$1")
  mkdir -p backups && chmod 700 backups
  bucket --output "backups/$name.partial" "$(setting BACKUP_BUCKET_URL)/$name" || fail 'the bucket does not give this file'
  mv "backups/$name.partial" "backups/$name"
  say "wrote backups/$name"
}

start() {
  VERSION=$1 compose up --detach --wait --wait-timeout 180 --remove-orphans || return 1
  for _ in $(seq 1 30); do
    if is_ready; then return 0; fi
    sleep 2
  done
  say "version $1 runs, but does not answer over HTTPS" >&2
  return 1
}

# A run cannot go on with another version of its agent, so a release that brings one ends it.
ending() {
  local versions
  versions=$(VERSION=$1 compose run --rm --no-deps -T worker node --input-type=module -e "
    import { createAgents } from './packages/agents/src/index.ts';
    console.log([...createAgents().values()].map(({ id, version }) => id + ' ' + version).join(','));") || return 1
  psql -d platform -At -v versions="$versions" <<'SQL'
select count(*) from agent_execution where finished_at is null
  and agent_id || ' ' || agent_version <> all (string_to_array(:'versions', ','))
SQL
}

# What is in progress. Runs go on after the start, and approvals keep their time limit.
in_progress() {
  psql -d platform -At <<'SQL'
select format('%s runs are open. %s approvals wait for a person. %s calls to models have no known cost yet, at most $%s',
  (select count(*) from agent_execution where finished_at is null),
  (select count(*) from approval where status = 'PENDING' and expires_at > now()),
  count(*), round(coalesce(sum(cost_micro_usd), 0) / 1000000.0, 2))
from usage_record u join agent_execution e on e.id = u.execution_id where u.is_estimate and e.finished_at is null
SQL
}

deploy() {
  [ $# -eq 1 ] || usage
  local new=$1 old lost
  old=$(current)
  [ -n "$(setting SMTP_URL)" ] || fail 'SMTP_URL is empty. Nobody could verify their email address'
  [ -n "$(setting AUDIT_ARCHIVE_URL)" ] || [ "$(setting AUDIT_ARCHIVE)" = off ] ||
    fail 'AUDIT_ARCHIVE_URL is empty. Set a bucket, or AUDIT_ARCHIVE=off to do without copies of the audit log'
  VERSION=$new compose pull --quiet --policy missing || fail "version $new cannot be fetched"
  VERSION=$new compose up --detach --wait postgres redis
  if [ -n "$old" ]; then
    say "$(in_progress || echo 'could not count what is in progress')"
    if lost=$(ending "$new"); then
      [ "$lost" = 0 ] || say "$lost unfinished runs belong to other versions of their agents and will end. Ctrl+C stops here"
      [ "$lost" = 0 ] || sleep "${GRACE_SECONDS:-10}"
    else
      say 'could not count the runs that this version ends' >&2
    fi
    backup
  fi
  # The old version keeps running meanwhile: migrations only add (docs/database-design.md).
  VERSION=$new compose run --rm migrate || fail 'migration failed. The old version is still running'
  if start "$new"; then
    [ -z "$old" ] || [ "$old" = "$new" ] || echo "$old" >.previous
    echo "$new" >.version
    say "version $new is running"
    return
  fi
  VERSION=$new compose logs --tail 30 api worker signer web >&2 || true
  [ -n "$old" ] && [ "$old" != "$new" ] || fail "version $new did not start"
  start "$old" || fail "version $new did not start, and neither did $old. Look at: docker ps -a"
  fail "version $new did not start. Version $old is running again"
}

rollback() {
  local previous
  previous=$(cat .previous 2>/dev/null) || fail 'there is no earlier version'
  start "$previous" || fail "version $previous did not start"
  mv .version .previous && echo "$previous" >.version
  say "version $previous is running. The database keeps its newer shape, which it understands"
}

reseal() {
  [ -n "$(current)" ] || fail 'deploy a version first'
  compose run --rm migrate node packages/integrations/src/reseal.ts ||
    fail 'keep the old key: some connections still need it'
  say 'the older keys are not needed any more, except for old backups'
}

restore() {
  [ $# -eq 2 ] || usage
  [ -n "$(current)" ] || fail 'deploy a version first'
  local answer
  plain=$(mktemp)
  trap 'rm -f "$plain"' EXIT
  # Read completely before anything is touched.
  age --decrypt -i "$2" <"$1" >"$plain" || fail 'cannot decrypt this file with this key'
  compose exec -T postgres pg_restore --list <"$plain" >/dev/null || fail 'this is not a backup'
  read -r -p 'This replaces everything in the database. Type "replace" to go on: ' answer
  [ "$answer" = replace ] || fail 'nothing was changed'
  backup
  compose stop api worker signer web
  psql -d postgres -c 'drop database platform with (force)' -c 'create database platform'
  compose exec -T postgres pg_restore -U postgres -d platform --exit-on-error <"$plain"
  # Brings an older backup up to date with the version that runs.
  compose run --rm migrate
  # Its queues belong to the database that is gone. The workers find open runs by themselves.
  compose restart redis
  start "$(current)" || fail 'the data is back, but the services did not start'
  say 'restored'
}

# What a container that looks healthy can still leave undone. One line for each kind of trouble.
waiting() {
  local signed=false copied=false
  [ -z "$(setting AUDIT_SIGNING_KEY)" ] || signed=true
  [ -z "$(setting AUDIT_ARCHIVE_URL)" ] || copied=true
  psql -d platform -At -v signed="$signed" -v copied="$copied" <<'SQL'
select 'runs lost their worker, and nobody takes them over' where exists (
  select from agent_execution where status = 'RUNNING' and lease_expires_at < now() - interval '5 minutes')
union all select 'runs have waited for more than 30 minutes' where exists (
  select from agent_execution where status = 'QUEUED' and queued_at < now() - interval '30 minutes')
union all select 'mail is not sent' where exists (
  select from email_outbox where attempts = 0 and failed_at is null and created_at < now() - interval '5 minutes')
union all select 'the audit log is not sealed' where exists (
  select from audit_log where seal is null and created_at < now() - interval '2 minutes')
union all select 'seals of the audit log are not signed' where :'signed' and exists (
  select from audit_seal where signature is null and sealed_at < now() - interval '5 minutes')
union all select 'the audit log is not copied to its bucket' where :'copied' and exists (
  select from audit_seal where archived_at is null and sealed_at < now() - interval '1 hour')
SQL
}

check() {
  local problems='' service state newest used url slow
  add() { problems+="$1"$'\n'; }
  for service in caddy web api worker signer postgres redis; do
    state=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
      "$(compose ps --all --quiet "$service")" 2>/dev/null) || state=missing
    case $state in healthy | running) ;; *) add "$service is $state" ;; esac
  done
  is_ready || add 'the site does not answer over HTTPS'
  # Tailscale renews its own.
  [ "$(setting FUNNEL)" = on ] || openssl s_client -connect 127.0.0.1:443 -servername "$(setting API_DOMAIN)" </dev/null 2>/dev/null |
    openssl x509 -noout -checkend "$((${CERTIFICATE_DAYS:-10} * 86400))" >/dev/null 2>&1 ||
    add 'the certificate is about to expire'
  used=$(df -P . | awk 'NR == 2 { print int($5) }')
  [ "$used" -lt "${MAX_DISK_PERCENT:-85}" ] || add "the disk is $used% full"
  newest=$(find backups -name '*.dump.age' -mmin -1560 2>/dev/null | head -1) || true
  [ -n "$newest" ] || add 'there is no backup from the last 26 hours'
  if [ -n "$(setting BACKUP_BUCKET_URL)" ] && [ -z "$(find backups/.copied -mmin -1560 2>/dev/null)" ]; then
    add 'no backup was copied to the bucket in the last 26 hours'
  fi
  if ! slow=$(waiting); then slow='the database cannot be asked'; fi
  [ -z "$slow" ] || add "$slow"
  url=$(setting ALERT_URL)
  if [ -z "$problems" ]; then
    say 'all good'
    [ -z "$url" ] || curl --silent --fail --max-time 10 --output /dev/null "$url"
    return
  fi
  printf '%s' "$problems" >&2
  [ -z "$url" ] || curl --silent --fail --max-time 10 --output /dev/null --data-binary "$problems" "$url/fail"
  exit 1
}

command=${1:-}
[ $# -eq 0 ] || shift
case $command in
  init) init "$@" ;;
  deploy | rollback | backup | fetch | restore | reseal | check)
    [ -f .env ] || fail 'run init first'
    "$command" "$@"
    ;;
  *) usage ;;
esac
