#!/bin/bash
# Drive GitHub Copilot CLI in tmux against the scripted model and keep the screens.
set -u
OUT=${OUT:-walk-out}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$OUT/screen" "$OUT/raw" "$OUT/events" "$OUT/published"
exec > >(tee -a "$OUT/driver.log") 2>&1
log() { echo "$(date -u +%H:%M:%S) $*"; }

unset GITHUB_TOKEN GH_TOKEN COPILOT_GITHUB_TOKEN GH_ENTERPRISE_TOKEN CI GITHUB_ACTIONS || true
export COPILOT_HOME="$OUT/copilot-home"
export COPILOT_CACHE_HOME="$OUT/copilot-cache"
export COPILOT_AUTO_UPDATE=false
export COPILOT_ALLOW_ALL=true
export HOOK_LOG="$OUT/hooks.jsonl"
export HOOK_MODE="$OUT/hook-mode"
export MODEL_LOG="$OUT/model.log"
export MODE_FILE="$OUT/model-mode"
export PORT=8765
mkdir -p "$COPILOT_HOME" "$COPILOT_CACHE_HOME"
echo allow > "$HOOK_MODE"
echo normal > "$MODE_FILE"
: > "$HOOK_LOG"
: > "$MODEL_LOG"

PLUGIN=$OUT/plugin
mkdir -p "$PLUGIN"
cp "$ROOT/walk/record-copilot/hook.sh" "$PLUGIN/hook.sh"
chmod +x "$PLUGIN/hook.sh"
python3 - "$PLUGIN" << 'PY'
import json, sys
plugin = sys.argv[1]
hook = f"{plugin}/hook.sh"
events = "sessionStart sessionEnd userPromptSubmitted userPromptTransformed preToolUse postToolUse postToolUseFailure permissionRequest agentStop errorOccurred notification".split()
hooks = {event: [{"type": "command", "bash": f"bash {hook} {event}", "timeoutSec": 20}] for event in events}
json.dump({"version": 1, "hooks": hooks}, open(f"{plugin}/hooks.json", "w"), indent=2)
json.dump({"name": "record", "version": "0.0.0", "description": "Record hook payloads"}, open(f"{plugin}/plugin.json", "w"), indent=2)
PY

cat > "$OUT/providers.json" << JSON
{
  "providers": [
    {
      "name": "fake",
      "type": "openai",
      "wireApi": "completions",
      "baseUrl": "http://127.0.0.1:${PORT}/v1",
      "apiKey": "scripted"
    }
  ],
  "models": [
    {
      "id": "m",
      "provider": "fake",
      "capabilities": { "supports": { "toolCalls": true, "vision": true, "streaming": true } }
    }
  ]
}
JSON
export COPILOT_PROVIDERS_CONFIG="$OUT/providers.json"

node "$ROOT/walk/record-copilot/model.mjs" &
echo $! > "$OUT/model.pid"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  curl -sf "http://127.0.0.1:$PORT/health" >/dev/null && break
  sleep 0.3
done

command -v copilot | tee "$OUT/which-copilot.txt"
copilot version > "$OUT/version.txt" 2>&1 || true
log "version: $(head -5 "$OUT/version.txt" | tr '\n' ' ')"

help_of() {
  local name=$1
  shift
  timeout 20 copilot "$@" > "$OUT/help-$name.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-$name.txt"
}
help_of cli --help
help_of topics help
help_of providers help providers
help_of environment help environment
help_of commands help commands
timeout 20 copilot models > "$OUT/help-models.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-models.txt"
timeout 20 copilot model --help > "$OUT/help-model-flag.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-model-flag.txt"
timeout 20 copilot sessions > "$OUT/help-sessions.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-sessions.txt"
timeout 20 copilot sessions list > "$OUT/help-sessions-list.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-sessions-list.txt"
timeout 20 copilot sessions --help > "$OUT/help-sessions-help.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-sessions-help.txt"
timeout 20 copilot help providers-env > "$OUT/help-providers-env.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-providers-env.txt"
timeout 20 copilot help input > "$OUT/help-input.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-input.txt"
timeout 20 copilot help hooks > "$OUT/help-hooks.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-hooks.txt"
timeout 20 copilot help sessions > "$OUT/help-sessions-topic.txt" 2>&1 || echo "exit:$?" >> "$OUT/help-sessions-topic.txt"

shot() { tmux -L "$1" capture-pane -t s -p -S -120 > "$OUT/screen/$2.txt" 2>/dev/null || true; }

stop_tmux() {
  shot "$1" "$1"
  tmux -L "$1" kill-server >/dev/null 2>&1 || true
}

start_tmux() {
  local name=$1 work=$2
  stop_tmux "$name"
  tmux -L "$name" new-session -d -s s -x 100 -y 32 -c "$work"
  tmux -L "$name" set-option -t s remain-on-exit on
  mkdir -p "$OUT/raw"
  tmux -L "$name" pipe-pane -t s -o "cat >> '$OUT/raw/$name.raw'"
}

wait_reply() {
  local needle=$1 seconds=$2 name=$3
  local start=0 i=0
  [[ -f $OUT/mark-$name ]] && start=$(cat "$OUT/mark-$name")
  while (( i < seconds )); do
    if tail -c +$((start + 1)) "$MODEL_LOG" | grep -q "\"reply\":\"$needle\""; then
      shot "$name" "$name"
      return 0
    fi
    sleep 1
    i=$((i + 1))
  done
  shot "$name" "$name"
  return 1
}
write_launch() {
  local work=$1
  shift
  {
    echo "#!/bin/bash"
    echo "cd $(printf '%q' "$work")"
    echo -n "exec env -u GITHUB_TOKEN -u GH_TOKEN -u COPILOT_GITHUB_TOKEN -u CI -u GITHUB_ACTIONS copilot"
    for arg in "$@"; do
      echo -n " $(printf '%q' "$arg")"
    done
    echo
  } > "$work/launch.sh"
  chmod +x "$work/launch.sh"
  log "launch $(basename "$work"): $(sanitize_line "$*")"
}

sanitize_line() {
  local text=$1
  text=${text//$ROOT/<repo>}
  text=${text//$OUT/<out>}
  text=${text//$HOME/<home>}
  text=${text//\/tmp\/copilot-work/<work>}
  printf '%s' "$text"
}

run_interactive() {
  local name=$1 sid=$2 model=$3
  shift 3
  local work=/tmp/copilot-work/$name
  rm -rf "$work"
  mkdir -p "$work"
  printf "original line\n" > "$work/note.txt"
  python3 - "$work/pic.png" << 'PY'
import pathlib, sys
pathlib.Path(sys.argv[1]).write_bytes(
    __import__("base64").b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
)
PY
  echo "$sid" > "$OUT/sid-$name.txt"
  echo "$work" > "$OUT/work-$name.txt"
  wc -c < "$MODEL_LOG" | tr -d " " > "$OUT/mark-$name"
  write_launch "$work" "$@" --model "$model" --add-dir "$work" --plugin-dir "$PLUGIN" --session-id "$sid" --allow-all --disable-builtin-mcps --no-auto-update --no-ask-user
  start_tmux "$name" "$work"
  tmux -L "$name" send-keys -t s "bash $(printf '%q' "$work/launch.sh")" Enter
}

copy_events() {
  local name=$1 sid=$2
  local found
  found=$(find "$COPILOT_HOME" -path "*${sid}*" -name events.jsonl -print 2>/dev/null | head -1)
  if [[ -n $found ]]; then
    sed -e "s|$ROOT|<repo>|g" -e "s|$HOME|<home>|g" -e "s|$OUT|<out>|g" -e "s|/tmp/copilot-work|<work>|g" "$found" > "$OUT/events/$name.jsonl"
  else
    echo "NO events.jsonl under COPILOT_HOME" > "$OUT/events/$name.jsonl"
  fi
  find "$COPILOT_HOME" -type f -printf '%P %s\n' 2>/dev/null | sort > "$OUT/events/$name.home.txt"
}

auth_block() {
  local name=$1
  shot "$name" "$name"
  if grep -q '"reply"' "$MODEL_LOG"; then
    return 1
  fi
  if grep -qiE 'sign in|log in|device code|authenticate|github.com/login|press enter' "$OUT/screen/$name.txt"; then
    echo "$name" > "$OUT/auth.txt"
    cp "$OUT/screen/$name.txt" "$OUT/auth-screen.txt"
    return 0
  fi
  return 1
}

log "help captured"
echo normal > "$MODE_FILE"
echo allow > "$HOOK_MODE"

# Legacy environment variables, no providers file.
unset COPILOT_PROVIDERS_CONFIG
export COPILOT_PROVIDER_BASE_URL="http://127.0.0.1:$PORT/v1"
export COPILOT_PROVIDER_TYPE=openai
export COPILOT_PROVIDER_API_KEY=scripted
SID_ENV=11111111-1111-4111-8111-111111111111
run_interactive env "$SID_ENV" m -i "CASE env. Reply with exactly hello-env."
wait_reply hello-env 25 env || log "env legacy: no hello-env"
shot env env
copy_events env "$SID_ENV"
stop_tmux env
unset COPILOT_PROVIDER_BASE_URL COPILOT_PROVIDER_TYPE COPILOT_PROVIDER_API_KEY
export COPILOT_PROVIDERS_CONFIG="$OUT/providers.json"

if [[ -f $OUT/auth.txt ]]; then
  log "stopped: account required"
else
  SID_START=22222222-2222-4222-8222-222222222222
  run_interactive start "$SID_START" fake/m -i "CASE start. Reply with exactly hello-start."
  if wait_reply hello-start 30 start; then
    sleep 1
    shot start start-before-second
    tmux -L start send-keys -t s -l "CASE second. Reply with exactly hello-second."
    tmux -L start send-keys -t s Enter
    wait_reply hello-second 25 start || log "no hello-second"
    sleep 1
    tmux -L start send-keys -t s -l "HALF-LINE-XYZ"
    sleep 0.6
    shot start half-typed
    tmux -L start send-keys -t s C-u
    sleep 0.4
    shot start half-cleared-cu
    tmux -L start send-keys -t s -l "HALF-AGAIN"
    sleep 0.4
    tmux -L start send-keys -t s C-c
    sleep 0.4
    shot start half-cleared-cc
    tmux -L start send-keys -t s -l "/model"
    tmux -L start send-keys -t s Enter
    sleep 2
    shot start model-picker
  else
    auth_block start && log "stopped: account required on start"
  fi
  copy_events start "$SID_START"
  # Close the terminal. Resume uses this id later.
  stop_tmux start

  if [[ ! -f $OUT/auth.txt ]]; then
    echo allow > "$HOOK_MODE"
    SID_TOOLS=33333333-3333-4333-8333-333333333333
    run_interactive tools "$SID_TOOLS" fake/m -i "CASE tools. Run a shell command, read note.txt, then edit note.txt."
    wait_reply tools-done 40 tools || log "tools: no tools-done"
    sleep 1
    shot tools tools
    cp "$(cat "$OUT/work-tools.txt")/note.txt" "$OUT/screen/tools-note.txt" 2>/dev/null || true
    copy_events tools "$SID_TOOLS"
    stop_tmux tools

    echo allow > "$HOOK_MODE"
    SID_BUSY=44444444-4444-4444-8444-444444444444
    : > "$OUT/flush.tsv"
    : > "$OUT/flush.log"
    : > "$OUT/flush.live"
    run_interactive busy "$SID_BUSY" fake/m -i "CASE busy. Use the shell, then reply."
    (
      prev=0
      while [[ -f $OUT/flush.live ]]; do
        found=$(find "$COPILOT_HOME" -path "*${SID_BUSY}*" -name events.jsonl 2>/dev/null | head -1)
        if [[ -n $found ]]; then
          lines=$(wc -l < "$found" | tr -d " ")
          bytes=$(wc -c < "$found" | tr -d " ")
          echo "$(date +%s%3N) lines=$lines bytes=$bytes" >> "$OUT/flush.tsv"
          if (( lines > prev )); then
            echo "--- $(date +%s%3N) lines=$lines ---" >> "$OUT/flush.log"
            tail -n +$((prev + 1)) "$found" >> "$OUT/flush.log"
            prev=$lines
          fi
        else
          echo "$(date +%s%3N) nofile" >> "$OUT/flush.tsv"
        fi
        sleep 0.2
      done
    ) &
    flush_pid=$!
    sleep 1.5
    log "busy keys: half line"
    tmux -L busy send-keys -t s -l "typed-while-busy"
    sleep 0.5
    shot busy busy-typed
    tmux -L busy send-keys -t s C-u
    sleep 0.4
    shot busy busy-after-cu
    log "busy keys: enter"
    tmux -L busy send-keys -t s -l "enter-while-busy reply exactly enter-ack"
    tmux -L busy send-keys -t s Enter
    sleep 0.4
    log "busy keys: queue"
    tmux -L busy send-keys -t s -l "queued-while-busy reply exactly queued-ack"
    tmux -L busy send-keys -t s C-q
    sleep 0.4
    shot busy busy-after-queue
    wait_reply busy-done 30 busy || log "busy: no busy-done"
    sleep 2
    shot busy busy-final
    rm -f "$OUT/flush.live"
    wait "$flush_pid" 2>/dev/null || true
    copy_events busy "$SID_BUSY"
    stop_tmux busy

    echo allow > "$HOOK_MODE"
    SID_STOP=55555555-5555-4555-8555-555555555555
    run_interactive stop "$SID_STOP" fake/m -i "CASE stop. Reply with exactly stop-not-interrupted."
    sleep 2
    shot stop stop-before
    tmux -L stop send-keys -t s Escape
    sleep 0.3
    tmux -L stop send-keys -t s Escape
    sleep 0.6
    shot stop stop-after-esc
    tmux -L stop send-keys -t s -l "after-stop reply exactly after-ack"
    tmux -L stop send-keys -t s Enter
    sleep 0.4
    shot stop stop-after-send
    wait_reply after-ack 20 stop || log "stop: no after-ack"
    sleep 1
    shot stop stop
    copy_events stop "$SID_STOP"
    stop_tmux stop

    echo 400 > "$MODE_FILE"
    SID_400=66666666-6666-4666-8666-666666666666
    run_interactive err400 "$SID_400" fake/m -i "CASE err400. Reply with exactly should-not-400."
    sleep 12
    shot err400 err400
    copy_events err400 "$SID_400"
    stop_tmux err400

    echo 429 > "$MODE_FILE"
    SID_429=77777777-7777-4777-8777-777777777777
    run_interactive err429 "$SID_429" fake/m -i "CASE err429. Reply with exactly should-not-429."
    sleep 12
    shot err429 err429
    copy_events err429 "$SID_429"
    stop_tmux err429
    echo normal > "$MODE_FILE"

    echo allow > "$HOOK_MODE"
    SID_THINK=88888888-8888-4888-8888-888888888888
    run_interactive think "$SID_THINK" fake/m -i "CASE think. Look at @pic.png and reply with exactly think-ack."
    wait_reply think-ack 25 think || log "think: no think-ack"
    sleep 1
    shot think think
    copy_events think "$SID_THINK"
    stop_tmux think

    echo deny > "$HOOK_MODE"
    SID_DENY=99999999-9999-4999-8999-999999999999
    run_interactive deny "$SID_DENY" fake/m -i "CASE deny. Run a shell command."
    wait_reply blocked-ack 25 deny || wait_reply ran-anyway 5 deny || log "deny: no result"
    sleep 1
    shot deny deny
    copy_events deny "$SID_DENY"
    stop_tmux deny

    echo fail > "$HOOK_MODE"
    SID_FAIL=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
    run_interactive fail "$SID_FAIL" fake/m -i "CASE fail. Run a shell command."
    wait_reply blocked-ack 25 fail || wait_reply ran-anyway 5 fail || log "fail: no result"
    sleep 1
    shot fail fail
    copy_events fail "$SID_FAIL"
    stop_tmux fail
    echo allow > "$HOOK_MODE"

    run_interactive resume "$SID_START" fake/m
    sleep 4
    shot resume resume-opened
    tmux -L resume send-keys -t s -l "CASE resume. Reply with exactly resume-ack."
    tmux -L resume send-keys -t s Enter
    wait_reply resume-ack 25 resume || log "resume: no resume-ack"
    sleep 1
    shot resume resume
    copy_events resume "$SID_START"
    stop_tmux resume
  fi
fi

python3 - "$OUT" << 'PY'
import pathlib, re, sys
out = pathlib.Path(sys.argv[1])
raw_dir = out / "raw"
osc_dir = out / "osc"
osc_dir.mkdir(exist_ok=True)
pat = re.compile(rb"\x1b\][^\x07\x1b]{0,300}(?:\x07|\x1b\\)")
for raw in sorted(raw_dir.glob("*.raw")):
    data = raw.read_bytes()
    found = pat.findall(data)
    unique = []
    for item in found:
        text = item.decode("ascii", "replace")
        if text not in unique:
            unique.append(text)
    (osc_dir / f"{raw.stem}.txt").write_text(
        "\n".join(unique[:80]) + f"\n# osc {len(found)} unique {len(unique)} bytes {len(data)} osc7501 {'yes' if b'\x1b]7501' in data else 'no'}\n"
    )
    if len(data) > 200_000:
        raw.write_bytes(data[:100_000] + b"\n# truncated\n" + data[-100_000:])
PY

mkdir -p "$OUT/published"
python3 - "$OUT" "$HOME" << 'PY'
import pathlib, sys
out, home = pathlib.Path(sys.argv[1]), sys.argv[2]
pub = out / "published"
pub.mkdir(exist_ok=True)
roots = [str(out), home, "/tmp/copilot-work", "/home/runner"]
def clean(text):
    for root in roots:
        text = text.replace(root, "<path>")
    return text
keep = []
for path in out.rglob("*"):
    if not path.is_file() or path.is_relative_to(pub) or "copilot-home" in path.parts or "copilot-cache" in path.parts:
        continue
    rel = path.relative_to(out)
    if path.suffix in {".txt", ".jsonl", ".log", ".tsv", ".json"} or path.name in {"driver.log", "hooks.jsonl"}:
        target = pub / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            target.write_text(clean(path.read_text(errors="replace")))
        except Exception as error:
            target.write_text(f"unreadable {error}\n")
print("published", sum(1 for _ in pub.rglob('*') if _.is_file()))
PY

# Home file names only, after the runs.
find "$COPILOT_HOME" -type f -printf '%P %s\n' 2>/dev/null | sort > "$OUT/published/home-files.txt"
if [[ -d $HOME/.copilot ]]; then
  find "$HOME/.copilot" -type f -printf '%P %s\n' 2>/dev/null | sort > "$OUT/published/default-home-files.txt"
else
  echo none > "$OUT/published/default-home-files.txt"
fi
log "done"
