#!/bin/sh
# Checks a pull request's branches, title and commits. CI passes them in as environment variables.
set -eu
here=$(dirname "$0")
refuse() {
  echo "$1" >&2
  exit 1
}

case "$BASE" in
  main)
    case "$HEAD" in
      development | hotfix/*) ;;
      *) refuse "Only development and hotfix/* merge into main, not $HEAD" ;;
    esac
    version=$(node -p "require('./package.json').version")
    if git rev-parse -q --verify "refs/tags/v$version" >/dev/null; then
      refuse "v$version is already released. Raise \"version\" in package.json"
    fi
    ;;
  *)
    case "$HEAD" in
      feature/* | fix/* | chore/* | docs/* | hotfix/* | dependabot/* | main) ;;
      *) refuse "Name the branch feature/, fix/, chore/, docs/ or hotfix/, not $HEAD" ;;
    esac
    ;;
esac

message=$(mktemp)
trap 'rm -f "$message"' EXIT
printf '%s\n' "$TITLE" >"$message"
sh "$here/check-commit-message.sh" "$message"
for commit in $(git rev-list --no-merges "$BASE_SHA..$HEAD_SHA"); do
  git log -1 --format=%B "$commit" >"$message"
  sh "$here/check-commit-message.sh" "$message"
done
