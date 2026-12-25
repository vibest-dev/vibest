#!/bin/sh
set -eu

run=51773430935
sum=b346f9be84a87652c6613dbee915af156dde00574b32e2c3e974b869521969af
trial=/tmp/vibest-folder-trial
real=$HOME
archive=$trial/download/vibest-darwin-arm64.tar.gz

if [ -n "${VIBEST_SESSION_ID:-}" ]; then
  echo "Run this in a terminal window of your own, not from an agent." >&2
  exit 1
fi

mkdir -p "$trial/download" "$trial/app" "$trial/tools" "$trial/tmp" "$trial/home/notes/2026"

if [ ! -x "$trial/app/bin/vibest" ]; then
  [ -f "$archive" ] || gh run download "$run" -R vibest-dev/vibest -n vibest-folder-trial -D "$trial/download"
  echo "$sum  $archive" | shasum -a 256 -c -
  tar -xzf "$archive" -C "$trial/app"
fi

ln -sf "$(command -v pi)" "$trial/tools/pi"
ln -sf "$(command -v hc)" "$trial/tools/hc"
ln -sf "$(mise which node)" "$trial/tools/node"

notes=$trial/home/notes
[ -f "$notes/sources.md" ] || printf '%s\n' '# Sources' '- 3 March: first talk with the printer, 400 copies' '- 18 March: the printer asks for the cover by 2 April' '- 9 April: proofs are back, two pages are wrong' > "$notes/sources.md"
[ -f "$notes/2026/plan.md" ] || printf '%s\n' '# Plan' 'Cover by 2 April, proofs by 9 April, books by 30 April.' > "$notes/2026/plan.md"
[ -f "$trial/home/.gitconfig" ] || printf '%s\n' '[user]' '  name = Trial' '  email = trial@example.com' > "$trial/home/.gitconfig"

for name in $(env | sed -nE 's/^((VIBEST|HC|HERDR|XDG|REX)_[A-Z0-9_]*)=.*/\1/p'); do
  unset "$name"
done
unset BASH_ENV ENV ZDOTDIR

export HOME="$trial/home" TMPDIR="$trial/tmp" SHELL=/bin/zsh PS1='trial %~ %# '
export PI_CODING_AGENT_DIR="$real/.pi/agent"
export PATH="$trial/app/bin:$trial/tools:/usr/bin:/bin:/usr/sbin:/sbin"
cd "$notes"
hc server start > /dev/null

[ $# -eq 0 ] || exec "$@"
exec /bin/zsh -f -i
