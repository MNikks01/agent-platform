#!/usr/bin/env bash
# Rehearses a server's life on this computer: install, update, broken update, rollback, loss of the
# database, restore. Uses its own containers and data, real HTTPS from Caddy's own authority, and the
# images `docker compose --profile app build` made. Needs ports 80 and 443. Ends by removing it all.
set -Eeuo pipefail
trap 'echo "FAILED: line $LINENO: $BASH_COMMAND" >&2' ERR
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
export PROJECT=platform-rehearsal CERTIFICATE_DAYS=0 MAX_DISK_PERCENT=101 GRACE_SECONDS=0
APP=app.rehearsal.localhost API=api.rehearsal.localhost
platform() { "$work/platform.sh" "$@"; }
ok() { echo "ok   $*"; }
bad() { echo "FAILED: $*" >&2; exit 1; }

alerts=''
clean() {
  [ -z "$alerts" ] || kill "$alerts" 2>/dev/null || true
  docker rm --force "$PROJECT-mail" "$PROJECT-bucket" >/dev/null 2>&1 || true
  VERSION=v1 docker compose --env-file "$work/.env" -f "$work/compose.yml" --profile migrate down --volumes >/dev/null 2>&1 || true
  docker image rm rehearsal/{api,web}:{v1,v2,broken} >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap clean EXIT

cp "$here"/{compose.yml,Caddyfile,platform.sh} "$work"
# Only on 127.0.0.1: nobody else needs the rehearsal, and some of GitHub's machines run a proxy of their
# own on 127.0.0.2:443, which makes it impossible to take port 443 on every address.
sed -i.bak -e "/^ *ports:/s/'\([0-9]\)/'127.0.0.1:\1/g" "$work/compose.yml"
[ "$(grep -c "'127.0.0.1:80:80', '127.0.0.1:443:443', '127.0.0.1:443:443/udp'" "$work/compose.yml")" = 1 ] || bad 'the ports of compose.yml changed'
for version in v1 v2; do
  docker tag agent-platform-api "rehearsal/api:$version"
  docker tag agent-platform-web "rehearsal/web:$version"
done
docker tag agent-platform-web rehearsal/web:broken
docker build --quiet --tag rehearsal/api:broken - >/dev/null <<'TEXT'
FROM rehearsal/api:v1
CMD ["node", "-e", "process.exit(1)"]
TEXT

# The real tool, from a container where it is not installed.
if ! command -v age >/dev/null; then
  docker build --quiet --tag rehearsal-age - >/dev/null <<'TEXT'
FROM alpine:3@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
RUN apk add --no-cache age
TEXT
  mkdir "$work/bin"
  for tool in age age-keygen; do
    printf '#!/bin/sh\nexec docker run --rm -i -v "%s:%s" rehearsal-age %s "$@"\n' "$work" "$work" "$tool" >"$work/bin/$tool"
    chmod +x "$work/bin/$tool"
  done
  export PATH="$work/bin:$PATH"
fi
age-keygen >"$work/key" 2>/dev/null
recipient=$(sed -n 's/^# public key: //p' "$work/key")

platform init "$APP" "$API" "$recipient" >/dev/null
[ -z "$(find "$work/.env" -perm +077 2>/dev/null || find "$work/.env" -perm /077)" ] || bad 'others can read .env'
platform init "$APP" "$API" "$recipient" 2>/dev/null && bad 'init replaced the secrets'
sed -i.bak -e 's|^IMAGES=.*|IMAGES=rehearsal|' -e 's|^SMTP_URL=.*|SMTP_URL=smtp://mail:1025|' "$work/.env"

# A store on another machine, which speaks S3.
bucket_key=$(openssl rand -hex 16)
docker run --detach --name "$PROJECT-bucket" --publish 127.0.0.1:8028:9000 \
  --env RUSTFS_ACCESS_KEY=rehearsal --env RUSTFS_SECRET_KEY="$bucket_key" \
  rustfs/rustfs@sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620 >/dev/null
sed -i.bak -e 's|^BACKUP_BUCKET_URL=.*|BACKUP_BUCKET_URL=http://127.0.0.1:8028/backups|' \
  -e 's|^BACKUP_BUCKET_ACCESS_KEY_ID=.*|BACKUP_BUCKET_ACCESS_KEY_ID=rehearsal|' \
  -e 's|^BACKUP_BUCKET_SECRET_ACCESS_KEY=.*|BACKUP_BUCKET_SECRET_ACCESS_KEY='"$bucket_key|" "$work/.env"
for _ in $(seq 1 30); do
  curl --silent --fail --user "rehearsal:$bucket_key" --aws-sigv4 aws:amz:us-east-1:s3 -X PUT http://127.0.0.1:8028/backups && break
  sleep 1
done

# Caddy makes its authority at the first start, and curl has to trust it before the first check.
VERSION=v1 docker compose --env-file "$work/.env" -f "$work/compose.yml" up --detach --no-deps --quiet-pull caddy || {
  # Mostly a port that is taken. Say by whom.
  sudo -n ss -tulpn 'sport = :80 or sport = :443' >&2 || true
  docker ps --all --format '{{.Names}} {{.Status}} {{.Ports}}' >&2
  bad 'Caddy did not start'
}
docker run --detach --name "$PROJECT-mail" --network "${PROJECT}_app" --network-alias mail \
  --publish 127.0.0.1:8026:8025 \
  axllent/mailpit@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721 >/dev/null
caddy=$(docker ps --quiet --filter "name=$PROJECT-caddy")
for _ in $(seq 1 30); do
  docker exec "$caddy" cat /data/caddy/pki/authorities/local/root.crt >"$work/ca.crt" 2>/dev/null && break
  sleep 1
done
export CURL_CA_BUNDLE="$work/ca.crt"

platform deploy v1 2>"$work/log" && bad 'started without copies of the audit log'
grep -q 'AUDIT_ARCHIVE=off' "$work/log" || bad 'does not say how to go on without copies of the audit log'
sed -i.bak 's|^AUDIT_ARCHIVE=.*|AUDIT_ARCHIVE=off|' "$work/.env"
platform deploy v1
ok 'installed, after a decision about copies of the audit log'

database() { docker exec "$(docker ps --quiet --filter "name=$PROJECT-postgres")" psql -qAtU postgres platform -c "$1"; }
ask() { # METHOD PATH [BODY]
  local options=(--silent --show-error --fail-with-body --cookie "$work/jar" --cookie-jar "$work/jar" -X "$1")
  if [ $# -eq 3 ]; then options+=(-H 'content-type: application/json' --data-binary "$3"); fi
  curl "${options[@]}" -H "origin: https://$APP" "https://$API/api/v1$2"
}
email=rehearsal@example.com password=$(openssl rand -hex 12)
ask POST /auth/sign-up/email "{\"name\":\"R\",\"email\":\"$email\",\"password\":\"$password\"}" >/dev/null
link=''
for _ in $(seq 1 30); do
  id=$(curl --silent http://127.0.0.1:8026/api/v1/messages | jq -r '.messages[0].ID // empty')
  if [ -n "$id" ]; then
    link=$(curl --silent "http://127.0.0.1:8026/api/v1/message/$id" | jq -r .Text | tr -d '\r' | grep -oE 'https://[^ ]+' | head -1)
    break
  fi
  sleep 1
done
[ -n "$link" ] || bad 'no mail arrived'
curl --silent --output /dev/null "$link"
sign_in() { ask POST /auth/sign-in/email "{\"email\":\"$email\",\"password\":\"$password\"}" >/dev/null; }
sign_in
workspace=$(ask POST /workspaces '{"name":"Rehearsal"}' | jq -r .data.id)
run=$(ask POST "/workspaces/$workspace/executions" '{"agentId":"diagnostic","input":{"scenario":"ok"}}' | jq -r .data.id)
finished() { [ "$(ask GET "/workspaces/$workspace/executions/$run" | jq -r .data.status)" = COMPLETED ]; }
for _ in $(seq 1 30); do
  if finished; then break; fi
  sleep 1
done
finished || bad 'the run did not finish'
ok 'a person signed up by mail over HTTPS, and an agent ran'

[ "$(curl --silent --output /dev/null --write-out '%{redirect_url}' "http://$APP/")" = "https://$APP/" ] ||
  bad 'plain HTTP is not redirected'
published=$(docker ps --filter "name=$PROJECT-" --format '{{.Names}} {{.Ports}}' | grep -- '->' | grep -v -e -caddy- -e -mail -e -bucket || true)
[ -z "$published" ] || bad "reachable from outside: $published"
ok 'plain HTTP is redirected, and only Caddy is reachable'

node -e "
  require('node:http').createServer((request, response) => {
    process.stdout.write(request.url + '\\n');
    response.end();
  }).listen(8027, '127.0.0.1');" >"$work/alerts" &
alerts=$!
echo 'ALERT_URL=http://127.0.0.1:8027/server' >>"$work/.env"
platform check 2>/dev/null && bad 'check did not notice that there is no backup'
grep -q '^/server/fail$' "$work/alerts" || bad 'no alert was sent'
old_run=$(database "insert into agent_execution (workspace_id, initiated_by, agent_id, agent_version, status, input, current_step, state, request_hash)
  select workspace_id, initiated_by, agent_id, '0', 'WAITING_FOR_APPROVAL', input, current_step, state, 'x' from agent_execution limit 1 returning id" | tr -d '\r')
[ -n "$old_run" ] || bad 'no run of an older version'
platform deploy v2 | tee "$work/log"
grep -q '^platform: 1 unfinished runs' "$work/log" || bad 'does not say which runs an update ends'
grep -qE '^platform: [0-9]+ runs are open\. ' "$work/log" || bad 'does not say what is in progress'
finished || bad 'the run is gone after an update'
platform check
grep -q '^/server$' "$work/alerts" || bad 'the good check was not reported'
ok 'alerts are sent'
ok 'updated, with a backup before'

if platform deploy broken >"$work/log" 2>&1; then bad 'a broken version was accepted'; fi
grep -q 'Version v2 is running again' "$work/log" || { cat "$work/log"; bad 'no return to v2'; }
finished || bad 'the site is down after a broken update'
ok 'a broken version was refused, and the old one came back by itself'

docker ps --quiet --filter "label=com.docker.compose.project=$PROJECT" | xargs docker stop >/dev/null
docker ps --all --quiet --filter "label=com.docker.compose.project=$PROJECT" --filter status=exited | xargs docker start >/dev/null
for _ in $(seq 1 30); do
  if finished 2>/dev/null; then break; fi
  sleep 2
done
finished || bad 'the site does not come back when the containers start in any order'
ok 'everything stopped and came back, as after a reboot'

platform rollback
finished || bad 'the site is down after a rollback'
ok 'rolled back by hand'

docker stop "$(docker ps --quiet --filter "name=$PROJECT-worker")" >/dev/null
database "insert into email_outbox (recipient, subject, body, created_at) values ('$email', 'Late', '', now() - interval '6 minutes')"
platform check 2>"$work/log" && bad 'check did not notice a stopped worker'
grep -q 'worker is' "$work/log" || bad 'check does not name the worker'
grep -q 'mail is not sent' "$work/log" || { cat "$work/log" >&2; bad 'check does not say what was left undone'; }
ok 'check notices a stopped worker'

platform backup
newest=$(find "$work/backups" -name '*.age' | sort | tail -1)
grep -q "$email" "$newest" && bad 'the backup is readable'
docker ps --all --quiet --filter "label=com.docker.compose.project=$PROJECT" | xargs docker rm --force >/dev/null
docker volume rm "${PROJECT}_postgres" >/dev/null
# The folder is gone with the server. Only .env was kept elsewhere.
lost_at=$SECONDS
rm -r -- "$work/backups" "$work/.version" "$work/.previous"
platform deploy v1 || bad 'cannot start on an empty disk'
sign_in 2>/dev/null >&2 && bad 'the data should be gone here'
platform fetch 20000101T000000Z-v1.dump.age 2>/dev/null && bad 'fetched a backup that does not exist'
platform fetch "$newest"
echo no | platform restore "$newest" "$work/key" >/dev/null 2>&1 && bad 'restore did not ask'
echo replace | platform restore "$newest" "$work/key"
sign_in
finished || bad 'the run is not in the restored data'
platform check
ok "the server was lost and restored from the encrypted backup in the bucket, in $((SECONDS - lost_at)) seconds"

old=$(sed -n 's/^ENCRYPTION_KEYS=//p' "$work/.env")
sed -i.bak "s|^ENCRYPTION_KEYS=.*|ENCRYPTION_KEYS=$(openssl rand -base64 32),$old|" "$work/.env"
platform reseal
ok 'a new encryption key took over'

# A hole in the worker, which reads what strangers wrote, must not give away the key that signs the log.
names() { docker exec "$(docker ps --quiet --filter "name=$PROJECT-$1")" node -p 'Object.keys(process.env).join(" ")'; }
[[ $(names worker) == *ENCRYPTION_KEYS* && $(names worker) != *AUDIT_* ]] || bad 'the worker knows how the audit log is signed'
[[ $(names signer) == *AUDIT_SIGNING_KEY* && $(names signer) != *ENCRYPTION_KEYS* && $(names signer) != *_API_KEY* ]] ||
  bad 'the signer has secrets it does not need'
ok 'only the signer has the key of the audit log'

# As an auditor would: with the public key and a role that can only read.
database "alter role platform_auditor login password 'rehearsal'"
sed -n 's/^AUDIT_SIGNING_KEY=//p' "$work/.env" | openssl base64 -d -A | openssl pkey -inform DER -pubout >"$work/public.pem"
verify() {
  VERSION=v1 docker compose --env-file "$work/.env" -f "$work/compose.yml" run --rm --no-deps -T \
    -e AUDITOR_DATABASE_URL=postgres://platform_auditor:rehearsal@postgres:5432/platform \
    worker node packages/database/src/verify-audit.ts --key /dev/stdin --database <"$work/public.pem"
}
# The newest entries are signed within ten seconds.
for _ in $(seq 1 10); do
  if verify >"$work/log" 2>&1; then break; fi
  sleep 3
done
verify >"$work/log" 2>&1 || { cat "$work/log" >&2; bad 'the audit log does not verify'; }
ok "the audit log verifies: $(tail -1 "$work/log")"
