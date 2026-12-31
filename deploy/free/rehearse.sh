#!/usr/bin/env bash
# Starts the container for a free host with that host's memory, on a database whose owner has only the rights
# that Neon gives, and checks that the programs run, keep their secrets apart and stop properly.
set -euo pipefail
cd "$(dirname "$0")/../.."

image=agent-platform/free:rehearsal app=free-rehearsal db=free-rehearsal-db net=free-rehearsal
password=$(openssl rand -hex 16)
cleanup() {
  docker rm --force --volumes "$app" "$db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
fail() {
  echo "FAILED: $1" >&2
  docker logs --tail 40 "$app" >&2 || true
  exit 1
}
within() { # SECONDS WHAT COMMAND...
  local end=$((SECONDS + $1)) what=$2
  shift 2
  until "$@" >/dev/null 2>&1; do
    ((SECONDS < end)) || fail "$what"
    sleep 1
  done
  echo "ok: $what"
}
logged() { grep --quiet "$1" <<<"$(docker logs "$app" 2>&1)"; }
ended() { [ "$(docker inspect --format '{{.State.Running}}' "$app")" = false ]; }

cleanup
trap cleanup EXIT
docker build --quiet --build-arg VARIANT=free --tag "$image" .
docker network create "$net" >/dev/null
docker run --detach --name "$db" --network "$net" --env POSTGRES_PASSWORD="$password" \
  "$(sed -n 's/^ *image: \(pgvector.*\)/\1/p' deploy/compose.yml)" >/dev/null
within 60 'the database answers' docker exec "$db" pg_isready --host 127.0.0.1 --username postgres
docker exec "$db" psql --quiet --username postgres \
  --command "create role neondb_owner login password '$password' createrole createdb bypassrls" \
  --command 'create database neondb owner neondb_owner'

url=postgres://platform_app:$password@$db:5432/neondb
docker run --rm --network "$net" --env DATABASE_URL="$url" \
  --env DATABASE_ADMIN_URL="postgres://neondb_owner:$password@$db:5432/neondb" \
  "$image" node packages/database/src/migrate.ts

auth_secret=$(openssl rand -base64 48) encryption_keys=$(openssl rand -base64 32)
signing_key=$(openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A)
# Render lets root change its user, but refused to change more. Nobody knows if it may signal other users.
run_app() { # MORE RIGHTS...
  docker run --detach --name "$app" --network "$net" --memory 512m --memory-swap 512m \
    --cap-drop ALL --cap-add SETUID --cap-add SETGID "$@" \
    --env DATABASE_URL="$url" --env DATABASE_POOL_SIZE=5 --env WORKER_CONCURRENCY=1 \
    --env API_ORIGIN=https://app.example.com --env WEB_ORIGIN=https://app.example.com \
    --env AUTH_SECRET="$auth_secret" --env ENCRYPTION_KEYS="$encryption_keys" \
    --env AUDIT_SIGNING_KEY="$signing_key" \
    --env SMTP_URL=smtp://127.0.0.1:2465 --env MAIL_FROM=no-reply@example.com \
    --env WORKER_AGENTS=diagnostic,devops --env TAVILY_API_KEY=rehearsal "$image" >/dev/null
}
run_app --cap-add KILL
ready="fetch('http://127.0.0.1:10000/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
within 90 'the API is ready' docker exec "$app" node -e "$ready"
within 60 'the worker runs' logged '"worker started"'
within 60 'the signer runs, with its key' logged '"signature":"on"'
docker exec "$app" redis-cli ping 2>&1 | grep NOAUTH >/dev/null || fail 'Redis does not ask for a password'
echo 'ok: Redis asks for its password'

# Each program sees its own settings only. The worker reads what strangers wrote, so it is the one to try.
docker exec --user worker "$app" bash -c 'for p in /proc/[0-9]*; do
    if [ "$(stat -c %U "$p" 2>/dev/null)" != worker ]; then
      ! cat "$p/environ" >/dev/null 2>&1 || exit 1
    elif grep --quiet "^node apps/worker" <<<"$(tr "\0" " " < "$p/cmdline")"; then
      own=$(tr "\0" "\n" < "$p/environ")
    fi
  done
  # All of its settings, also those at the end of a line in start.sh.
  for name in REDIS_URL SMTP_URL WORKER_AGENTS TAVILY_API_KEY; do
    grep --quiet "^$name=" <<<"$own" || exit 1
  done
  ! grep --quiet -E "^(AUDIT_|AUTH_SECRET)" <<<"$own"' ||
  fail 'the worker lacks its settings, or can read those of another program'
echo 'ok: the settings are apart'
docker exec "$app" bash -c 'for p in /proc/[0-9]*; do
    name=$(cat "$p/comm" 2>/dev/null) || continue
    case $name in node* | redis-server | MainThread) [ "$(stat -c %u "$p")" != 0 ] || exit 1 ;; esac
  done' || fail 'a program runs as root'
echo 'ok: no program runs as root'

docker stats --no-stream --format 'memory: {{.MemUsage}}' "$app"
docker stop --time 30 "$app" >/dev/null
[ "$(docker inspect --format '{{.State.ExitCode}}' "$app")" = 0 ] || fail 'it did not stop by itself'
echo 'ok: it stops by itself'

docker start "$app" >/dev/null
within 90 'it starts again' docker exec "$app" node -e "$ready"
docker rm --force "$app" >/dev/null
run_app
within 90 'it is ready where root may not send signals' docker exec "$app" node -e "$ready"
kill_redis() {
  docker exec --user redis "$app" bash -c 'for p in /proc/[0-9]*; do
      if grep --quiet redis-server "$p/comm"; then kill -9 "${p#/proc/}" && exit; fi
    done
    exit 1'
}
kill_redis
within 40 'it ends when one program is gone, so that the host starts it again' ended
docker start "$app" >/dev/null
within 20 'Redis is killed while the others start' kill_redis
within 40 'it ends then too' ended
echo 'The container for a free host works.'
