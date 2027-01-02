#!/bin/bash
# CI makes Kilo skip the interactive screen. A real terminal is the point of this walk.
OUT=${OUT:-$(pwd)/walk-out}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT" /tmp/kilo-home /tmp/kilo-walk/work /tmp/kilo-home/.config /tmp/kilo-home/.local/share /tmp/kilo-home/.local/state /tmp/kilo-home/.cache
printf 'hello' > /tmp/kilo-walk/work/note.txt
printf 'ok' > /tmp/kilo-walk/hook-mode
: > /tmp/kilo-walk/cmd
: > /tmp/kilo-walk/hooks.jsonl
: > /tmp/kilo-walk/model.log
cp "$HERE/plugin.mjs" /tmp/kilo-walk/plugin.mjs
base64 -d > /tmp/kilo-walk/dot.png << 'PNG'
iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==
PNG

step() { echo "$(date -u +%H:%M:%S) $*" | tee -a "$OUT/steps.txt"; }

collect() {
  cp -f /tmp/kilo-walk/hooks.jsonl "$OUT/hooks.jsonl" 2>/dev/null || true
  cp -f /tmp/kilo-walk/model.log "$OUT/model.log" 2>/dev/null || true
  find /tmp/kilo-home -type f 2>/dev/null | sed 's|/tmp/kilo-home|HOME|' | sort > "$OUT/config-after.txt" || true
  latest=$(ls -t /tmp/kilo-home/.local/share/kilo/log/*.log 2>/dev/null | head -1 || true)
  if [ -n "$latest" ]; then
    tail -c 60000 "$latest" | sed 's|/home/runner|RUNNER_HOME|g; s|/tmp/kilo-home|HOME|g' > "$OUT/kilo-log.txt" || true
  fi
  python3 - "$OUT" << 'PY'
import pathlib, re, sys
out = pathlib.Path(sys.argv[1])
raws = list(out.glob("raw*.bin"))
lines = []
for raw in raws:
    data = raw.read_bytes()
    lines.append(f"{raw.name} bytes={len(data)} has7501={b'7501' in data}")
    found = re.findall(rb"\x1b\]([0-9]+);([^\x07\x1b]{0,120})", data)
    counts = {}
    for code, payload in found:
        key = (code.decode(), payload.decode("utf8", "replace"))
        counts[key] = counts.get(key, 0) + 1
    for (code, payload), count in sorted(counts.items()):
        lines.append(f"osc {code} x{count} {payload}")
    if len(data) > 2_000_000:
        raw.write_bytes(data[:200_000] + b"\n-- truncated --\n" + data[-200_000:])
text = "\n".join(lines) if lines else "no raw terminal bytes"
(out / "osc.txt").write_text(text + "\n")
for path in out.iterdir():
    if path.suffix not in {".txt", ".jsonl", ".log", ".typescript"}: continue
    try:
        body = path.read_text(errors="replace")
    except Exception:
        continue
    body = body.replace("/home/runner", "RUNNER_HOME")
    path.write_text(body)
PY
  if [ -f /tmp/kilo-walk/model.pid ]; then kill "$(cat /tmp/kilo-walk/model.pid)" 2>/dev/null || true; fi
  tmux kill-session -t kilo 2>/dev/null || true
}
trap collect EXIT

if ! kilo --version > "$OUT/version.txt" 2>&1; then
  step "kilo binary did not start"
  exit 1
fi
step "version $(cat "$OUT/version.txt")"

WORK=/tmp/kilo-walk/work node "$HERE/model.mjs" /tmp/kilo-walk/port /tmp/kilo-walk/model.log &
echo $! > /tmp/kilo-walk/model.pid
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -s /tmp/kilo-walk/port ] && break
  sleep 0.2
done
PORT=$(cat /tmp/kilo-walk/port)
step "model port $PORT"

python3 - "$PORT" << 'PY'
import json, shlex, sys
port = sys.argv[1]
cfg = {
  "model": "fake/m",
  "small_model": "fake/m",
  "enabled_providers": ["fake"],
  "permission": {"*": "allow"},
  "lsp": False,
  "formatter": False,
  "plugin": ["file:///tmp/kilo-walk/plugin.mjs"],
  "provider": {
    "fake": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Fake",
      "options": {"baseURL": f"http://127.0.0.1:{port}/v1", "apiKey": "test", "timeout": 20000, "headerTimeout": False},
      "models": {
        "m": {
          "name": "m",
          "tool_call": True,
          "reasoning": True,
          "attachment": True,
          "interleaved": "reasoning_content",
          "limit": {"context": 8000, "output": 2000},
        }
      },
    }
  },
}
lines = [
  "export HOME=/tmp/kilo-home",
  "export XDG_CONFIG_HOME=/tmp/kilo-home/.config",
  "export XDG_DATA_HOME=/tmp/kilo-home/.local/share",
  "export XDG_STATE_HOME=/tmp/kilo-home/.local/state",
  "export XDG_CACHE_HOME=/tmp/kilo-home/.cache",
  "export KILO_DB=/tmp/kilo-walk/kilo.db",
  "export KILO_DISABLE_PROJECT_CONFIG=1",
  "export KILO_DISABLE_MODELS_FETCH=1",
  "export KILO_DISABLE_AUTOUPDATE=1",
  "export KILO_DISABLE_DEFAULT_PLUGINS=1",
  "export KILO_DISABLE_LSP_DOWNLOAD=1",
  "export KILO_DISABLE_AUTOCOMPACT=1",
  "export KILO_DISABLE_CLAUDE_CODE=1",
  "export KILO_DISABLE_EXTERNAL_SKILLS=1",
  "export TERM=xterm-256color",
  "export FAKE_API_KEY=test",
  "unset CI",
  "unset GITHUB_ACTIONS",
  "export KILO_CONFIG_CONTENT=" + shlex.quote(json.dumps(cfg)),
]
open("/tmp/kilo-walk/env.sh", "w").write("\n".join(lines) + "\n")
PY

find /tmp/kilo-home -type f 2>/dev/null | sed 's|/tmp/kilo-home|HOME|' | sort > "$OUT/config-before.txt" || true

cat > /tmp/kilo-walk/models.sh << 'SH'
#!/bin/bash
set -a
. /tmp/kilo-walk/env.sh
set +a
echo "=== models ==="
kilo models
echo "=== models fake ==="
kilo models fake
SH
cat > /tmp/kilo-walk/chosen.sh << 'SH'
#!/bin/bash
set -a
. /tmp/kilo-walk/env.sh
set +a
export KILO_DB=/tmp/kilo-walk/chosen.db
cd /tmp/kilo-walk/work
exec kilo run --session ses_chosen_by_us --model fake/m --auto --format json "MODE-REPLY chosen-id"
SH
cat > /tmp/kilo-walk/launch.sh << 'SH'
#!/bin/bash
set -a
. /tmp/kilo-walk/env.sh
set +a
cd /tmp/kilo-walk/work
exec kilo --model fake/m --auto --prompt "MODE-REPLY boot" .
SH
chmod +x /tmp/kilo-walk/models.sh /tmp/kilo-walk/chosen.sh /tmp/kilo-walk/launch.sh

step "models"
timeout 50 script -q -e -c "bash /tmp/kilo-walk/models.sh" "$OUT/models.typescript" > "$OUT/models.txt" 2>&1 || step "models timed out or failed"

step "chosen session id"
timeout 70 script -q -e -c "bash /tmp/kilo-walk/chosen.sh" "$OUT/chosen.typescript" > "$OUT/chosen.txt" 2>&1 || step "chosen timed out or failed"

closes() {
  local n
  n=$(grep -c 'session.turn.close' /tmp/kilo-walk/hooks.jsonl 2>/dev/null || true)
  echo "${n:-0}"
}

wait_close() {
  local before=$1 timeout=$2 i=0 now
  while [ "$i" -lt "$timeout" ]; do
    now=$(closes)
    if [ "$now" -gt "$before" ]; then return 0; fi
    sleep 1
    i=$((i + 1))
  done
  step "timeout waiting for turn close ($timeout s)"
  return 1
}

shot() {
  tmux capture-pane -t kilo -p -S -160 > "$OUT/pane-$1.txt" 2>/dev/null || true
  tmux capture-pane -t kilo -e -p -S -40 > "$OUT/esc-$1.txt" 2>/dev/null || true
  tmux display-message -t kilo -p '#{pane_title}' > "$OUT/title-$1.txt" 2>/dev/null || true
  echo "$1 hooks=$(closes)" >> "$OUT/steps.txt"
}

type_line() {
  tmux send-keys -t kilo -l "$1"
  sleep 0.4
  tmux send-keys -t kilo Enter
}

dump_db() {
  local name=$1 db=/tmp/kilo-walk/kilo.db
  {
    echo "db=$db"
    if [ ! -f "$db" ]; then
      echo missing
      find /tmp/kilo-home /tmp/kilo-walk -name '*.db' -o -name '*.db-*' 2>/dev/null | sed 's|/tmp/kilo-home|HOME|'
      return
    fi
    sqlite3 -cmd ".timeout 1000" "$db" << 'SQL'
.tables
SELECT id, title FROM session;
SELECT id, json_extract(data,'$.role') FROM message ORDER BY time_created;
SELECT json_extract(data,'$.type'), json_extract(data,'$.tool'), json_extract(data,'$.state.status'), substr(coalesce(json_extract(data,'$.text'), json_extract(data,'$.state.input.command'), json_extract(data,'$.state.input.filePath'), ''), 1, 140) FROM part ORDER BY time_created;
SELECT json_extract(data,'$.role'), substr(data, 1, 240) FROM message WHERE json_extract(data,'$.role')='assistant' ORDER BY time_created;
SELECT type, seq, substr(data, 1, 180) FROM session_message ORDER BY time_created LIMIT 50;
SQL
  } > "$OUT/db-$name.txt" 2>&1 || true
}

step "tui"
tmux new-session -d -s kilo -x 120 -y 36
tmux set-option -t kilo remain-on-exit on
tmux pipe-pane -t kilo -o "cat >> $OUT/raw.bin"
tmux send-keys -t kilo "bash /tmp/kilo-walk/launch.sh" Enter
sleep 5
shot boot-5
if ! wait_close 0 90; then shot boot-timeout; fi
shot boot
dump_db boot

if ! grep -q '"hook":"load"' /tmp/kilo-walk/hooks.jsonl 2>/dev/null && ! grep -q '"listening"' /tmp/kilo-walk/model.log 2>/dev/null; then
  step "stopped: plugin did not load and the model was never asked"
  exit 0
fi
if ! grep -q '"path"' /tmp/kilo-walk/model.log 2>/dev/null; then
  step "model received no completion request; keeping the screen and stopping"
  exit 0
fi

step "second message"
before=$(closes)
type_line "MODE-REPLY second"
wait_close "$before" 60 || true
shot second

step "tools"
printf 'ok' > /tmp/kilo-walk/hook-mode
before=$(closes)
type_line "MODE-TOOLS run the three tools"
wait_close "$before" 90 || true
shot tools
{ echo "--- note ---"; cat /tmp/kilo-walk/work/note.txt 2>/dev/null || echo missing; } > "$OUT/note-tools.txt"
dump_db tools

step "slow"
before=$(closes)
: > "$OUT/poll-slow.txt"
(
  for _ in $(seq 1 50); do
    ms=$(date +%s%3N)
    line=$(sqlite3 -cmd ".timeout 300" /tmp/kilo-walk/kilo.db "SELECT (SELECT count(*) FROM message), (SELECT count(*) FROM part), (SELECT group_concat(json_extract(data,'$.type')) FROM part);" 2>/dev/null || echo locked)
    echo "$ms $line" >> "$OUT/poll-slow.txt"
    sleep 0.2
  done
) &
poll=$!
type_line "MODE-SLOW please think"
wait_close "$before" 40 || true
wait "$poll" 2>/dev/null || true
shot slow
dump_db slow

step "type while working"
before=$(closes)
type_line "MODE-HOLD type-while-working"
sleep 2
type_line "typed-while-working"
shot while-typed
wait_close "$before" 30 || true
before=$(closes)
wait_close "$before" 20 || true
shot while-done
dump_db while

step "escape then type"
before=$(closes)
type_line "MODE-HOLD stop-me"
sleep 2
shot before-esc
tmux send-keys -t kilo Escape
sleep 0.6
shot after-esc-once
tmux send-keys -t kilo Escape
sleep 2
shot after-esc
wait_close "$before" 20 || true
before=$(closes)
type_line "MODE-REPLY after-stop"
wait_close "$before" 40 || true
shot after-stop
dump_db stop

step "half line"
tmux send-keys -t kilo -l "half-written"
sleep 0.5
shot half-before
tmux send-keys -t kilo C-c
sleep 0.5
shot half-ctrl-c
if grep -q "half-written" "$OUT/pane-half-ctrl-c.txt" 2>/dev/null; then
  tmux send-keys -t kilo -l "half-written"
  sleep 0.3
  tmux send-keys -t kilo C-u
  sleep 0.3
  shot half-ctrl-u
fi

step "hook throw"
printf 'throw' > /tmp/kilo-walk/hook-mode
before=$(closes)
type_line "MODE-TOOLS hook-throw"
wait_close "$before" 40 || true
shot hook-throw
printf 'ok' > /tmp/kilo-walk/hook-mode
dump_db hook-throw

step "permission deny"
printf 'deny' > /tmp/kilo-walk/hook-mode
before=$(closes)
type_line "MODE-TOOLS hook-deny"
wait_close "$before" 40 || true
shot hook-deny
printf 'ok' > /tmp/kilo-walk/hook-mode
dump_db hook-deny

step "400"
before=$(closes)
type_line "MODE-400 fail this"
wait_close "$before" 40 || true
shot err-400
dump_db err-400

step "429"
before=$(closes)
type_line "MODE-429 limit this"
wait_close "$before" 80 || true
shot err-429
dump_db err-429

step "plugin send"
before=$(closes)
echo send > /tmp/kilo-walk/cmd
wait_close "$before" 40 || true
shot plugin-send
dump_db plugin-send

step "plugin abort"
before=$(closes)
type_line "MODE-HOLD plugin-abort"
sleep 2
echo abort > /tmp/kilo-walk/cmd
sleep 2
shot plugin-abort
wait_close "$before" 25 || true
dump_db plugin-abort

step "v2 client"
echo v2create > /tmp/kilo-walk/cmd
sleep 3
shot v2create
before=$(closes)
type_line "MODE-HOLD v2-interrupt"
sleep 2
echo v2interrupt > /tmp/kilo-walk/cmd
sleep 2
shot v2interrupt
wait_close "$before" 20 || true
before=$(closes)
echo v2prompt > /tmp/kilo-walk/cmd
wait_close "$before" 30 || true
shot v2prompt
dump_db v2

step "picture"
before=$(closes)
echo file > /tmp/kilo-walk/cmd
wait_close "$before" 40 || true
shot picture
dump_db picture

SID=$(sqlite3 -cmd ".timeout 1000" /tmp/kilo-walk/kilo.db "SELECT id FROM session ORDER BY time_created LIMIT 1;" 2>/dev/null || true)
echo "$SID" > "$OUT/session-id.txt"
step "close terminal session=$SID"
tmux kill-session -t kilo || true
sleep 1

if [ -n "$SID" ]; then
  step "resume"
  cat > /tmp/kilo-walk/resume.sh << SH
#!/bin/bash
set -a
. /tmp/kilo-walk/env.sh
set +a
cd /tmp/kilo-walk/work
exec kilo --session "$SID" --model fake/m --auto .
SH
  chmod +x /tmp/kilo-walk/resume.sh
  tmux new-session -d -s kilo -x 120 -y 36
  tmux set-option -t kilo remain-on-exit on
  tmux pipe-pane -t kilo -o "cat >> $OUT/raw-resume.bin"
  tmux send-keys -t kilo "bash /tmp/kilo-walk/resume.sh" Enter
  sleep 12
  shot resume
  before=$(closes)
  type_line "MODE-REPLY resumed"
  wait_close "$before" 50 || true
  shot resume-sent
  dump_db resume
  tmux kill-session -t kilo || true
fi

step "done"
exit 0
