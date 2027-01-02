import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

import pkg from "../package.json" with { type: "json" }

const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-copilot ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: copilot" "${USER_AGENT_HEADER}: vibest-copilot/${version}" "content-type: \${3:-text/plain}" 2>&1
}
seen="\${TMPDIR:-/tmp}/vibest-$(id -u)/copilot-\${VIBEST_SESSION_ID:-}-\${VIBEST_PROCESS_ID:-}"
# Copilot runs no hook for a stopped or a failed turn; only its events.jsonl says so. One watcher follows the file
# from the prompt until that line or the turn's agentStop. It reports agentStop too: Copilot writes the file late, and
# the reply is in it once the hook's own line is. A turn stopped before any answer leaves no line: Copilot cuts it out
# of the file again, so the watcher also ends the turn when the prompt's own line is gone.
stopped_at() {
  sed -n 's/.*"timestamp" *: *\\([0-9]*\\).*/\\1/p' "$seen.stop" 2>/dev/null
}
written_stop() {
  grep -q "\\"hookType\\":\\"agentStop\\".*\\"timestamp\\":$1" "$2" 2>/dev/null
}
# The watcher and the next prompt can both find one stop: one posts it, the other waits until it is posted.
post_stop() {
  until mkdir "$seen.posting" 2>/dev/null; do sleep 0.1; done
  if [ -f "$seen.stop" ]; then
    post /api/hook/copilot/execution-end "$(cat "$seen.stop")" >/dev/null
    rm -f "$seen.stop"
  fi
  rmdir "$seen.posting"
}
# Read while it is written, so it appears whole.
keep() {
  printf '%s' "$2" >"$1.tmp" && mv "$1.tmp" "$1"
}
# Copilot starts a message queued with Ctrl+Q as soon as a turn stops, maybe before the watcher has reported that
# end: the next prompt reports it first, so each answer stays with its own message.
settle() {
  stopped=$(stopped_at)
  [ -n "$stopped" ] || return 0
  for _ in 1 2 3 4 5; do
    written_stop "$stopped" "$1" && break
    sleep 1
  done
  post_stop
}
watch_turn() {
  token=$(date +%s).$$
  written=
  printf '%s' "$token" >"$seen.watch"
  while [ "$(cat "$seen.watch" 2>/dev/null)" = "$token" ] && kill -0 "$1" 2>/dev/null; do
    stopped=$(stopped_at)
    if [ -n "$stopped" ] && written_stop "$stopped" "$3"; then
      post_stop
      return
    fi
    if grep -q "\\"hookType\\":\\"userPromptSubmitted\\".*\\"timestamp\\":$5" "$3" 2>/dev/null; then
      written=1
    elif [ -n "$written" ]; then
      post /api/hook/copilot/execution-end "{\\"sessionId\\":\\"$2\\",\\"line\\":{\\"type\\":\\"abort\\"}}" >/dev/null
      return
    fi
    line=$(tail -n +"$(($4 + 1))" "$3" 2>/dev/null | grep -m 1 -E '^\\{"type":"(abort|session\\.error)"')
    if [ -n "$line" ]; then
      last=$(cat "$seen.error" 2>/dev/null)
      post /api/hook/copilot/execution-end "{\\"sessionId\\":\\"$2\\",\\"line\\":$line,\\"lastError\\":\${last:-null}}" >/dev/null
      return
    fi
    sleep 1
  done
}
if [ -z "\${VIBEST_SESSION_ID:-}" ]; then
  cat >/dev/null
  exit 0
fi
input=$(cat)
case "\${1:-}" in
  guard)
    out=$(post /api/hook/copilot/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      reason=$(printf '%s' "\${out:-vibest harness hook exited $rc}" | tr -cd '[:print:]' | tr -d '"\\\\')
      printf '{"permissionDecision":"deny","permissionDecisionReason":"%s; the tool call is refused."}\\n' "$reason"
    fi
    ;;
  start)
    post /api/hook/copilot/ready '{}' 'application/json' >/dev/null
    ;;
  prompt)
    session=$(printf '%s' "$input" | tr '\\n' ' ' | sed -n 's/.*"sessionId" *: *"\\([^"]*\\)".*/\\1/p')
    events="\${COPILOT_HOME:-$HOME/.copilot}/session-state/$session/events.jsonl"
    sent=$(printf '%s' "$input" | tr '\\n' ' ' | sed -n 's/.*"timestamp" *: *\\([0-9]*\\).*/\\1/p')
    settle "$events"
    post /api/hook/copilot/prompt "$input" >/dev/null
    mkdir -p -m 700 "\${seen%/*}"
    rm -f "$seen.error"
    # exec, not a redirect on the call: dash keeps a copy of the hook's output open for a redirected function, and
    # Copilot waits for that output to close.
    (
      exec </dev/null >/dev/null 2>&1
      watch_turn "$PPID" "$session" "$events" "$(cat "$events" 2>/dev/null | wc -l)" "$sent"
    ) &
    ;;
  error)
    mkdir -p -m 700 "\${seen%/*}"
    keep "$seen.error" "$input"
    ;;
  request)
    post /api/hook/copilot/request "$input" >/dev/null
    ;;
  stop)
    keep "$seen.stop" "$input"
    ;;
esac
exit 0
`

const hook = (action: string) => ({
  type: "command",
  bash: `sh "$COPILOT_HOOK_DIR/vibest.sh" ${action}`,
  timeoutSec: 30,
})

const on = (action: string) => [hook(action)]

const question = { ...hook("request"), matcher: "ask_user" }

export const files = (version: string) => ({
  "plugin.json": `${JSON.stringify({ name: "vibest", version: version, description: pkg.description }, null, 2)}\n`,
  "hooks.json": `${JSON.stringify(
    {
      version: 1,
      hooks: {
        sessionStart: on("start"),
        userPromptSubmitted: on("prompt"),
        preToolUse: [hook("guard"), question],
        postToolUse: [question],
        postToolUseFailure: [question],
        errorOccurred: on("error"),
        agentStop: on("stop"),
      },
    },
    null,
    2,
  )}\n`,
  "vibest.sh": hookScript(version),
})
