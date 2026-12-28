import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

import pkg from "../package.json" with { type: "json" }

const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-grok ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: grok" "${USER_AGENT_HEADER}: vibest-grok/${version}" "content-type: \${3:-text/plain}" 2>&1
}
in_vibest() {
  [ -n "\${VIBEST_SESSION_ID:-}" ]
}
field_of() {
  printf '%s' "$input" | tr '\\n' ' ' | sed -n 's/.*"'"$1"'" *: *"\\([^"]*\\)".*/\\1/p'
}
session_of() {
  field_of sessionId
}
seen="\${TMPDIR:-/tmp}/vibest-$(id -u)/grok-\${VIBEST_SESSION_ID:-}-\${VIBEST_PROCESS_ID:-}"
own_session() {
  session=$(session_of)
  [ -n "$session" ] || return 1
  mkdir -p -m 700 "\${seen%/*}"
  [ -s "$seen" ] || printf '%s' "$session" >"$seen"
  [ "$(cat "$seen")" = "$session" ]
}
# grok reports a cancelled turn off its command loop, so its StopCancelled can come after the next turn's
# UserPromptSubmit: a turn end whose promptId started before the newest turn is an older turn's.
older_turn() {
  turn=$(field_of promptId)
  [ -n "$turn" ] && grep -qxF -- "$turn" "$seen.turns" 2>/dev/null && [ "$(tail -n 1 "$seen.turns")" != "$turn" ]
}
case "\${1:-}" in
  guard)
    if ! in_vibest; then cat >/dev/null; echo '{"decision":"allow"}'; exit 0; fi
    input=$(cat)
    out=$(post /api/hook/grok/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      reason=$(printf '%s' "\${out:-vibest harness hook exited $rc}" | tr -cd '[:print:]' | tr -d '"\\\\')
      printf '{"decision":"deny","reason":"%s; the tool call is refused."}\\n' "$reason"
    fi
    ;;
  start)
    input=$(cat)
    if in_vibest; then
      session=$(session_of)
      [ -z "$session" ] || { mkdir -p -m 700 "\${seen%/*}"; printf '%s' "$session" >"$seen"; }
      post /api/hook/grok/ready '{}' 'application/json' >/dev/null
    fi
    ;;
  prompt)
    input=$(cat)
    if in_vibest && own_session; then
      turn=$(field_of promptId)
      [ -z "$turn" ] || printf '%s\\n' "$turn" >>"$seen.turns"
      post /api/hook/grok/prompt "$input" >/dev/null
    fi
    ;;
  request)
    input=$(cat)
    if in_vibest && own_session; then post /api/hook/grok/request "$input" >/dev/null; fi
    ;;
  stop)
    input=$(cat)
    if in_vibest && own_session && ! older_turn; then post /api/hook/grok/execution-end "$input" >/dev/null; fi
    ;;
esac
exit 0
`

const hook = (action: string) => ({
  type: "command",
  command: "sh",
  args: ["${GROK_PLUGIN_ROOT}/hooks/vibest.sh", action],
  timeout: 30,
})

const on = (action: string) => [{ hooks: [hook(action)] }]

const question = { matcher: "ask_user_question", hooks: [hook("request")] }

export const files = (version: string) => ({
  "plugin.json": `${JSON.stringify({ name: "vibest", version: version, description: pkg.description }, null, 2)}\n`,
  "hooks/hooks.json": `${JSON.stringify(
    {
      hooks: {
        SessionStart: on("start"),
        UserPromptSubmit: on("prompt"),
        PreToolUse: [{ matcher: "", hooks: [{ ...hook("guard"), failClosed: true }] }, question],
        PostToolUse: [question],
        PostToolUseFailure: [question],
        Stop: on("stop"),
        StopFailure: on("stop"),
        StopCancelled: on("stop"),
      },
    },
    null,
    2,
  )}\n`,
  "hooks/vibest.sh": hookScript(version),
})
