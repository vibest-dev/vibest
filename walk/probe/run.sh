#!/bin/bash
OUT=${OUT:-$PWD/walk-out}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT" /tmp/probe/home /tmp/probe/work /tmp/probe/skills/probe-skill
cd /tmp/probe/work && git init -q . && cd - >/dev/null
printf 'hello\n' > /tmp/probe/work/note.txt
printf -- '---\nname: probe-skill\ndescription: a probe\n---\nhi\n' > /tmp/probe/skills/probe-skill/SKILL.md
cp "$HERE/plugin.mjs" /tmp/probe/plugin.mjs
DOT=iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==
echo $DOT | base64 -d > /tmp/probe/work/dot.png

node "$HERE/model.mjs" /tmp/probe/port /tmp/probe/model.jsonl &
MODEL=$!
sleep 1
export PORT=$(cat /tmp/probe/port)
export HOME=/tmp/probe/home TERM=xterm-256color
unset CI GITHUB_ACTIONS

config() {
  node -e '
    const [options] = process.argv.slice(1)
    console.log(JSON.stringify({
      plugin: [["file:///tmp/probe/plugin.mjs", JSON.parse(options)]],
      skills: { paths: ["/tmp/probe/skills"] },
      model: "fake/m",
      provider: { fake: { npm: "@ai-sdk/openai-compatible", options: { baseURL: "http://127.0.0.1:" + process.env.PORT + "/v1", apiKey: "test" },
        models: { m: { name: "m", tool_call: true, reasoning: true, attachment: true, modalities: { input: ["text", "image"], output: ["text"] }, interleaved: "reasoning_content", limit: { context: 100000, output: 2000 } } } } },
    }))
  ' "$1"
}
start() {
  export KILO_CONFIG_CONTENT=$(config "$1")
  shift
  tmux new-session -d -s kilo -x 120 -y 40 -c /tmp/probe/work -e "KILO_CONFIG_CONTENT=$KILO_CONFIG_CONTENT" -e "HOME=$HOME" "kilo --auto $* /tmp/probe/work; sleep 600"
}
closes() { grep -c '"type":"session.turn.close"' /tmp/probe/hooks.jsonl 2>/dev/null || true; }
await_close() {
  for _ in $(seq 1 ${2:-40}); do
    [ "$(closes)" -gt "$1" ] && return
    sleep 1
  done
  echo "no turn end after: $3" >> "$OUT/steps.txt"
}
shot() { sleep 1; tmux capture-pane -t kilo -p -S -200 > "$OUT/pane-$1.txt"; }
order() { echo "$2" > /tmp/probe/cmd; echo "== $1 $(date +%s%3N)" >> "$OUT/steps.txt"; }
mark() { echo "{\"step\":\"$1\"}" >> /tmp/probe/hooks.jsonl; echo "{\"step\":\"$1\"}" >> /tmp/probe/model.jsonl; }
step() { mark "$1"; before=$(closes); order "$1" "$2"; await_close "$before" 40 "$1"; shot "$1"; }
type_line() { tmux send-keys -t kilo -l "$1"; sleep 0.5; tmux send-keys -t kilo Enter; }

mark boot
start '{}' --prompt '"MODE-REPLY boot"'
await_close 0 90 boot
shot boot
step tools '{"op":"send","text":"MODE-TOOLS run the tools"}'
step picture "{\"op\":\"send\",\"text\":\"MODE-REPLY look\",\"picture\":\"data:image/png;base64,$DOT\"}"

mark busy
before=$(closes)
order busy '{"op":"send","text":"MODE-HOLD first"}'
sleep 2
order busy-second '{"op":"send","text":"MODE-HOLD second, sent while busy"}'
sleep 14
shot busy

mark abort
before=$(closes)
order abort-hold '{"op":"send","text":"MODE-HOLD stop me"}'
sleep 2
order abort '{"op":"abort"}'
await_close "$before" 20 abort
shot abort
step after-abort '{"op":"send","text":"MODE-REPLY after stop"}'

step ask '{"op":"send","text":"MODE-ASK ask me"}'

mark shell
type_line '!echo typed-by-person'
sleep 5
shot shell
mark compact
before=$(closes)
type_line '/compact'
sleep 10
shot compact

step err400 '{"op":"send","text":"MODE-400 fail"}'
step err429 '{"op":"send","text":"MODE-429 limit"}'

SID=$(sqlite3 $HOME/.local/share/kilo/kilo.db "select id from session order by time_created limit 1")
tmux kill-session -t kilo
mark resume
before=$(closes)
start "{\"session\":\"$SID\",\"resume\":true}" --session "$SID" --prompt '"MODE-REPLY resumed"'
await_close "$before" 60 resume
shot resume
tmux kill-session -t kilo

mark plan
before=$(closes)
start '{}' --agent plan --prompt '"MODE-PLAN plan it"'
await_close "$before" 30 plan
sleep 5
shot plan

DB=$HOME/.local/share/kilo/kilo.db
for table in session message part; do
  sqlite3 -json "$DB" "select * from $table order by time_created, id" > "$OUT/$table.json"
done
sqlite3 "$DB" .schema > "$OUT/schema.sql"
find $HOME -type f | sed "s|$HOME|HOME|" | sort > "$OUT/home.txt"
cp /tmp/probe/hooks.jsonl /tmp/probe/model.jsonl "$OUT/"
kill $MODEL
tmux kill-server 2>/dev/null || true
