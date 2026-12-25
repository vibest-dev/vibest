#!/bin/sh
set -eu

run=51776090387
sum=95ec8f63ac9a7e3a65d7d01917f25a0cd311711a74a7d6cf003620adbbccb46e
trial=/tmp/vibest-folder-trial
task="请让两个帮手同时做：一个根据 sources.md 写 summary.md，另一个把 plan.md 里的日期做成表格写进 dates.md。做完告诉我各自改了哪些文件。"
archive=$trial/download/vibest-darwin-arm64.tar.gz

if [ -n "${VIBEST_SESSION_ID:-}" ]; then
  echo "Run this in a terminal window of your own, not from an agent." >&2
  exit 1
fi

umask 077
mkdir -p "$trial/download" "$trial/app" "$trial/tools" "$trial/zsh" "$trial/tmp" "$trial/run" "$trial/notes"

if [ ! -x "$trial/app/bin/vibest" ]; then
  [ -f "$archive" ] || gh run download "$run" -R vibest-dev/vibest -n vibest-folder-trial -D "$trial/download"
  echo "$sum  $archive" | shasum -a 256 -c -
  tar -xzf "$archive" -C "$trial/app"
  ln -s "$(command -v pi)" "$trial/tools/pi"
  ln -s "$(command -v hc)" "$trial/tools/hc"
  ln -s "$(mise which node)" "$trial/tools/node"
  printf '%s\n' '# Sources' '- 3 March: first talk with the printer, 400 copies' '- 18 March: the printer asks for the cover by 2 April' '- 9 April: proofs are back, two pages are wrong' > "$trial/notes/sources.md"
  printf '%s\n' '# Plan' 'Cover by 2 April, proofs by 9 April, books by 30 April.' > "$trial/notes/plan.md"
fi

for name in $(env | sed -nE 's/^((VIBEST|HC|HERDR)_[A-Z0-9_]*)=.*/\1/p'); do
  unset "$name"
done
unset BASH_ENV ENV

export VIBEST_HOME="$trial/vibest" PI_CODING_AGENT_SESSION_DIR="$trial/pi-sessions" TMPDIR="$trial/tmp"
export HC_SESSION=folder-trial XDG_STATE_HOME="$trial/state" XDG_RUNTIME_DIR="$trial/run" XDG_CONFIG_HOME="$trial/config"
export ZDOTDIR="$trial/zsh" SHELL=/bin/zsh
export PATH="$trial/app/bin:$trial/tools:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin"
cd "$trial/notes"
hc server start > /dev/null

[ $# -gt 0 ] || set -- vibest --runtime hc --harness pi --provider tcpa --model glm-5.4 --agent coordinator -- "$task"
exec "$@"
