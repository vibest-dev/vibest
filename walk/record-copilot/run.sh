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
hooks = {event: [{"type": "command", "bash": f"bash {hook} {event}", "timeoutSec": 4 if event == "preToolUse" else 20}] for event in events}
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
  write_launch "$work" "$@" --model "$model" --add-dir "$work" --plugin-dir "$PLUGIN" --session-id "$sid" --allow-all --disable-builtin-mcps --no-auto-update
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


ask() {
  local name=$1 sid=$2 mode=$3
  echo "$mode" > "$HOOK_MODE"
  run_interactive "$name" "$sid" fake/m -i "CASE ask. Ask me a question."
  sleep 12
  shot "$name" "$name"
}
ask askdeny 11111111-1111-4111-8111-111111111111 answer
copy_events askdeny 11111111-1111-4111-8111-111111111111
stop_tmux askdeny
ask askshow 22222222-2222-4222-8222-222222222222 allow
tmux -L askshow send-keys -t s Escape
sleep 2
shot askshow askshow-esc1
tmux -L askshow send-keys -t s Escape
sleep 2
shot askshow askshow-esc2
tmux -L askshow send-keys -t s -l "after-stop reply exactly after-ack"
tmux -L askshow send-keys -t s Enter
sleep 5
shot askshow askshow-after
copy_events askshow 22222222-2222-4222-8222-222222222222
stop_tmux askshow

echo slow > "$HOOK_MODE"
run_interactive slow 33333333-3333-4333-8333-333333333333 fake/m -i "CASE deny. Run a shell command."
sleep 20
shot slow slow
copy_events slow 33333333-3333-4333-8333-333333333333
stop_tmux slow

echo allow > "$HOOK_MODE"
echo 429 > "$MODE_FILE"
SID=44444444-4444-4444-8444-444444444444
run_interactive err429 "$SID" fake/m -i "CASE err429. Reply with exactly should-not-429."
for i in $(seq 1 90); do
  sleep 10
  f=$(find "$COPILOT_HOME" -path "*$SID*" -name events.jsonl | head -1)
  if grep -qE '"type":"(session.error|assistant.turn_end|abort)"' "$f" 2>/dev/null; then break; fi
done
log "429 ended after $((i * 10))s"
sleep 3
shot err429 err429
copy_events err429 "$SID"
stop_tmux err429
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