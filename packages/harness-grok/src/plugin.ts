import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

import pkg from "../package.json" with { type: "json" }

export const HOOK = `#!/bin/sh
# @vibest/harness-grok ${pkg.version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-\${VIBEST_CLI:-vibest}}" harness hook "$1" "${HARNESS_HEADER}: grok" "${USER_AGENT_HEADER}: vibest-grok/${pkg.version}" "content-type: \${3:-text/plain}" 2>&1
}
in_vibest() {
  [ -n "\${VIBEST_SESSION_ID:-}" ] && [ -n "\${VIBEST_PROJECT_ID:-}" ]
}
session_of() {
  printf '%s' "$input" | tr '\\n' ' ' | sed -n 's/.*"sessionId" *: *"\\([^"]*\\)".*/\\1/p'
}
seen="\${TMPDIR:-/tmp}/vibest-$(id -u)/grok-\${VIBEST_SESSION_ID:-}-\${VIBEST_PROCESS_ID:-\${VIBEST_PROCESS:-}}"
own_session() {
  session=$(session_of)
  [ -n "$session" ] || return 1
  mkdir -p -m 700 "\${seen%/*}"
  [ -s "$seen" ] || printf '%s' "$session" >"$seen"
  [ "$(cat "$seen")" = "$session" ]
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
    if in_vibest && own_session; then post /api/hook/grok/prompt "$input" >/dev/null; fi
    ;;
  stop)
    input=$(cat)
    if in_vibest && own_session; then post /api/hook/grok/execution-end "$input" >/dev/null; fi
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

export const files = {
  "plugin.json": `${JSON.stringify({ name: "vibest", version: pkg.version, description: pkg.description }, null, 2)}\n`,
  "hooks/hooks.json": `${JSON.stringify(
    {
      hooks: {
        SessionStart: on("start"),
        UserPromptSubmit: on("prompt"),
        PreToolUse: [{ matcher: "", hooks: [{ ...hook("guard"), failClosed: true }] }],
        Stop: on("stop"),
        StopFailure: on("stop"),
        StopCancelled: on("stop"),
      },
    },
    null,
    2,
  )}\n`,
  "hooks/vibest.sh": HOOK,
} satisfies Readonly<Record<string, string>>
