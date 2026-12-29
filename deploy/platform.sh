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
platform.sh backup                                  writes an encrypted copy of the database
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
compose() { VERSION=${VERSION:-$(current)} docker compose --env-file .env -f compose.yml "$@"; }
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

# Fill these in.
SMTP_URL=
MAIL_FROM="Agent Platform <no-reply@$1>"
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
OPENROUTER_API_KEY=
# Prices of further models: <provider>/<model>=<dollars per million tokens in>:<out>, with commas.
MODEL_PRICES=
TAVILY_API_KEY=
E2B_API_KEY=
# A bucket with object lock, for copies of the audit log that nobody can change.
AUDIT_ARCHIVE_URL=
AUDIT_ARCHIVE_REGION=us-east-1
AUDIT_ARCHIVE_ACCESS_KEY_ID=
AUDIT_ARCHIVE_SECRET_ACCESS_KEY=
AUDIT_ARCHIVE_DAYS=365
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

deploy() {
  [ $# -eq 1 ] || usage
  local new=$1 old
  old=$(current)
  [ -n "$(setting SMTP_URL)" ] || fail 'SMTP_URL is empty. Nobody could verify their email address'
  VERSION=$new compose pull --quiet --policy missing || fail "version $new cannot be fetched"
  VERSION=$new compose up --detach --wait postgres redis
  [ -z "$old" ] || backup
  # The old version keeps running meanwhile: migrations only add (docs/database-design.md).
  VERSION=$new compose run --rm migrate || fail 'migration failed. The old version is still running'
  if start "$new"; then
    [ -z "$old" ] || [ "$old" = "$new" ] || echo "$old" >.previous
    echo "$new" >.version
    say "version $new is running"
    return
  fi
  VERSION=$new compose logs --tail 30 api worker web >&2 || true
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
  compose stop api worker web
  psql -d postgres -c 'drop database platform with (force)' -c 'create database platform'
  compose exec -T postgres pg_restore -U postgres -d platform --exit-on-error <"$plain"
  # Brings an older backup up to date with the version that runs.
  compose run --rm migrate
  # Its queues belong to the database that is gone. The workers find open runs by themselves.
  compose restart redis
  start "$(current)" || fail 'the data is back, but the services did not start'
  say 'restored'
}

check() {
  local problems='' service state newest used url
  add() { problems+="$1"$'\n'; }
  for service in caddy web api worker postgres redis; do
    state=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
      "$(compose ps --all --quiet "$service")" 2>/dev/null) || state=missing
    case $state in healthy | running) ;; *) add "$service is $state" ;; esac
  done
  is_ready || add 'the site does not answer over HTTPS'
  openssl s_client -connect 127.0.0.1:443 -servername "$(setting API_DOMAIN)" </dev/null 2>/dev/null |
    openssl x509 -noout -checkend "$((${CERTIFICATE_DAYS:-10} * 86400))" >/dev/null 2>&1 ||
    add 'the certificate is about to expire'
  used=$(df -P . | awk 'NR == 2 { print int($5) }')
  [ "$used" -lt "${MAX_DISK_PERCENT:-85}" ] || add "the disk is $used% full"
  newest=$(find backups -name '*.dump.age' -mmin -1560 2>/dev/null | head -1) || true
  [ -n "$newest" ] || add 'there is no backup from the last 26 hours'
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
  deploy | rollback | backup | restore | reseal | check)
    [ -f .env ] || fail 'run init first'
    "$command" "$@"
    ;;
  *) usage ;;
esac
