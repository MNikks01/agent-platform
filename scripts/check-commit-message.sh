#!/bin/sh
# Checks one commit message, read from a file. Used by the commit hook and by CI.
set -eu
subject=$(grep -v '^#' "$1" | sed -n '1p')
case "$subject" in 'Merge '* | 'Revert '*) exit 0 ;; esac

types='feat|fix|docs|refactor|test|perf|build|ci|chore|revert'
if ! printf '%s\n' "$subject" | grep -Eq "^($types)(\([a-z0-9-]+\))?!?: .+"; then
  echo "Commit subject must look like \"feat(web): add the approval page\", with one of: $types" >&2
  echo "Got: $subject" >&2
  exit 1
fi
if grep -Eiq '^co-authored-by:.*(claude|anthropic)' "$1"; then
  echo 'Commits here do not name an AI tool as co-author.' >&2
  exit 1
fi
