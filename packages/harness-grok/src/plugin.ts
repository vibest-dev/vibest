import { PROTOCOL } from "@vibest/schema/version"

import pkg from "../package.json" with { type: "json" }

export const HOOK = `#!/bin/sh
# @vibest/harness-grok ${pkg.version}: posts hooks directly to vibest.sock.
sock="\${VIBEST_HOME:-$HOME/.vibest}/vibest.sock"
log="\${VIBEST_HOME:-$HOME/.vibest}/vibestd.log"
post() {
  route="$1"
  body="$2"
  ctype="\${3:-text/plain}"
  tmp=$(mktemp "\${TMPDIR:-/tmp}/vibest-grok-hook.XXXXXX") || return 1
  trap 'rm -f "$tmp"' EXIT INT TERM
  for delay in 0.1 0.3 0.9 ""; do
    set -- -sS --max-time 5 --unix-socket "$sock" -o "$tmp" -w '%{http_code}' -X POST -H "content-type: $ctype" -H "vibest-protocol: ${PROTOCOL}" -H "vibest-caller: session" -H "vibest-plugin-version: ${pkg.version}" -H "vibest-session-id: $VIBEST_SESSION_ID" -H "vibest-project-id: $VIBEST_PROJECT_ID" -H "vibest-harness: grok"
    if [ -n "\${VIBEST_PROCESS:-}" ]; then
      set -- "$@" -H "vibest-process: $VIBEST_PROCESS"
    fi
    code=$(printf '%s' "$body" | curl "$@" --data-binary @- "http://vibest$route" 2>/dev/null)
    rc=$?
    if [ "$rc" -eq 0 ] && [ "$code" -ge 200 ] && [ "$code" -lt 300 ]; then
      cat "$tmp"
      rm -f "$tmp"
      return 0
    fi
    if [ "$rc" -eq 7 ] || [ "$code" = "503" ]; then
      if [ -n "$delay" ]; then
        sleep "$delay"
        continue
      fi
    fi
    printf '%s vibest: grok %s of session %s did not reach vibestd (curl=%s http=%s): %s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$route" "$VIBEST_SESSION_ID" "$rc" "\${code:-000}" "$(cat "$tmp" 2>/dev/null)" >>"$log"
    rm -f "$tmp"
    return 1
  done
}
in_vibest() {
  [ -n "\${VIBEST_SESSION_ID:-}" ] && [ -n "\${VIBEST_PROJECT_ID:-}" ]
}
session_of() {
  printf '%s' "$input" | tr '\\n' ' ' | sed -n 's/.*"sessionId" *: *"\\([^"]*\\)".*/\\1/p'
}
seen="\${TMPDIR:-/tmp}/vibest-grok-\${VIBEST_SESSION_ID:-}-\${VIBEST_PROCESS:-}"
own_session() {
  session=$(session_of)
  [ -n "$session" ] || return 1
  [ -s "$seen" ] || printf '%s' "$session" >"$seen"
  [ "$(cat "$seen")" = "$session" ]
}
case "\${1:-}" in
  guard)
    if ! in_vibest; then cat >/dev/null; echo '{"decision":"allow"}'; exit 0; fi
    input=$(cat)
    out=$(post /api/hook/grok/guard "$input")
    if [ $? -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      echo '{"decision":"deny","reason":"vibestd unreachable; the tool call is refused."}'
    fi
    ;;
  start)
    input=$(cat)
    if in_vibest; then
      session=$(session_of)
      [ -z "$session" ] || printf '%s' "$session" >"$seen"
      post /api/hook/ready '{}' 'application/json' >/dev/null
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
