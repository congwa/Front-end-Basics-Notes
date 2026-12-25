#!/usr/bin/env bash
# Send a validated static release from CI. Only this step needs SFO credentials.
set -euo pipefail
umask 077
dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/sub2.XXXXXXXX")
cleanup() {
  unlink "$dir/id"
  unlink "$dir/known_hosts"
  rmdir "$dir"
}
trap cleanup EXIT
printf '%s\n' "$KEY" > "$dir/id"
printf '%s %s\n' "$HOST" "$HOST_KEY" > "$dir/known_hosts"
unset KEY
ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$dir/known_hosts" -i "$dir/id" "sub2-notes@$HOST" "$GITHUB_SHA" < site.tar.gz
