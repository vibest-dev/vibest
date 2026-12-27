#!/usr/bin/env bash
# old.sh <archive>: the released 0.0.8 and the vibest of this commit let each other in with their codes, and a home of 0.0.8
# is opened by this one with the environments it let in. Only for a machine that is thrown away. No code is printed.
set -euo pipefail
unset CI GITHUB_ACTIONS GITHUB_TOKEN
mkdir -p "$HOME/new" "$HOME/old"
tar -xzf "$1" -C "$HOME/new"
curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.8/vibest-linux-x64.tar.gz | tar -xz -C "$HOME/old"
on() { VIBEST_HOME="$HOME/home-$1" "$HOME/$2/bin/vibest" "${@:3}"; }
quiet() { sed -E 's/vbi1_[A-Za-z0-9_-]+/…/g'; }
code() { sed -nE 's/.*--invite (vbi1_[^ ]+).*/\1/p'; }
wait_for() {
  for _ in $(seq 60); do
    if on "$1" "$2" environment ls | jq -e "$3" > /dev/null; then echo "ok    $4"; return; fi
    sleep 1
  done
  echo "FAIL  $4"
  on "$1" "$2" environment ls | quiet
  exit 1
}
echo "a runs $(on a old --version), b runs $(on b new --version)"
on a old server start
on b new server start
on a old environment add b --invite "$(on b new environment invite 2> /dev/null | code)" 2>&1 | quiet | tail -3
wait_for a old '.data[0] | .name == "b" and .status == "connected"' "0.0.8 came in with a code of this one"
wait_for b new '.guests[0].connected and .phones == [] and (.name | type) == "string"' "this one lists 0.0.8 as a guest"
on b new environment add a --invite "$(on a old environment invite 2> /dev/null | code)" 2>&1 | quiet | tail -3
wait_for b new '.data[0] | .name == "a" and .status == "connected"' "this one came in with a code of 0.0.8"
wait_for a old '.guests[0].connected' "0.0.8 lists this one as a guest"
[ -n "$(on a new environment invite 2> /dev/null | code)" ] || { echo "FAIL  the new command gets no invite from a vibestd 0.0.8"; exit 1; }
echo "ok    the new command gets its invite from a vibestd 0.0.8"
before=$(on a old environment ls | jq -c '[.guests[] | {environmentId, name}]')
on a old server stop --yes || on a old server stop
on a new server start
wait_for a new ".guests | map({environmentId, name}) == $before" "the home of 0.0.8 keeps its guest"
wait_for a new '.guests[0].connected and .data[0].status == "connected"' "both connections are back after the update"
used=$(on b new environment invite 2> /dev/null | code)
on b new environment revoke "$(on b new environment ls | jq -r '.guests[0].environmentId')" | quiet
wait_for b new '.guests == []' "revoked"
on a new environment remove b > /dev/null
on a new environment add b --invite "$used" 2>&1 | quiet | tail -3
wait_for b new '.guests[0].connected' "and in again"
if on a new environment add c --invite "$used" > "$HOME/again.txt" 2>&1; then echo "FAIL  a used code let it in"; exit 1; fi
quiet < "$HOME/again.txt"
echo "ok    a code works once"
