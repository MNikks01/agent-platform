#!/usr/bin/env bash
# Runs Redis, the API, the worker and the signer in one container, for hosts whose free plan gives one.
# Each program has its own user and sees only its own settings, so the worker cannot read the signing key.
set -euo pipefail

REDIS_PASSWORD=$(head -c 32 /dev/urandom | base64 | tr -d '+/=\n')
export REDIS_URL=redis://:$REDIS_PASSWORD@127.0.0.1:6379
programs=()
shared='PATH NODE_ENV NODE_OPTIONS NODE_COMPILE_CACHE LOG_LEVEL DATABASE_URL DATABASE_POOL_SIZE'

# start USER 'NAMES OF ITS SETTINGS' COMMAND...
start() {
  local user=$1 keep=" $shared ${2//$'\n'/ } " name
  shift 2
  (
    for name in $(compgen -e); do
      [[ $keep == *" $name "* ]] || unset "$name"
    done
    exec setpriv --reuid="$user" --regid="$user" --clear-groups --no-new-privs "$@"
  ) <&0 & # Without this, bash gives a program in the background an empty input.
  programs+=($!)
}

# Not `wait -n`: it forgets a program that was killed before the waiting began.
# Not `kill -0`: a host may not let root send signals to other users' programs.
all_run() {
  local program
  for program in "${programs[@]}"; do
    [ -e "/proc/$program" ] || return 1
  done
}

stop() { # EXIT CODE
  trap - TERM INT
  local program
  for program in "${programs[@]}"; do
    # Where signals are not allowed, the programs end with the container.
    if [ -e "/proc/$program" ] && ! kill "$program" 2>/dev/null; then exit "$1"; fi
  done
  wait
  exit "$1"
}
trap 'stop 0' TERM INT

# The password goes in through a pipe: anybody can read a command line.
start redis '' redis-server - <<<"bind 127.0.0.1
save \"\"
shutdown-on-sigterm nosave force
maxmemory 48mb
maxmemory-policy noeviction
requirepass $REDIS_PASSWORD"

NODE_OPTIONS=--max-old-space-size=128 start node \
  'HOST PORT API_ORIGIN WEB_ORIGIN TRUSTED_PROXIES REDIS_URL AUTH_SECRET ENCRYPTION_KEYS INTEGRATION_NETWORKS
  RATE_LIMIT_PER_MINUTE AUTH_RATE_LIMIT_PER_MINUTE MAX_ACTIVE_RUNS DEFAULT_MODEL' \
  node apps/api/src/main.ts

# The API first: a visitor is waiting for it, and there is a tenth of a processor for all of them.
until (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; do
  all_run || stop 1
  sleep 1
done

NODE_OPTIONS=--max-old-space-size=192 start worker \
  'RELEASE REDIS_URL ENCRYPTION_KEYS INTEGRATION_NETWORKS SMTP_URL MAIL_FROM WORKER_CONCURRENCY WORKER_AGENTS
  ANTHROPIC_API_KEY OPENAI_API_KEY OPENROUTER_API_KEY NVIDIA_API_KEY GEMINI_API_KEY MODEL_PRICES TAVILY_API_KEY
  E2B_API_KEY VERCEL_SANDBOX_TOKEN VERCEL_SANDBOX_TEAM_ID VERCEL_SANDBOX_PROJECT_ID' \
  node apps/worker/src/main.ts

NODE_OPTIONS=--max-old-space-size=64 start signer \
  'AUDIT_SIGNING_KEY AUDIT_ARCHIVE AUDIT_ARCHIVE_URL AUDIT_ARCHIVE_REGION AUDIT_ARCHIVE_ACCESS_KEY_ID
  AUDIT_ARCHIVE_SECRET_ACCESS_KEY AUDIT_ARCHIVE_DAYS' \
  node apps/worker/src/signer.ts

# One of them stopped: stop the rest too, and the host starts the container again.
while all_run; do
  sleep 1
done
echo 'a program stopped, so the container stops' >&2
stop 1
