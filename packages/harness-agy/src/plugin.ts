import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

import pkg from "../package.json" with { type: "json" }

export const PLUGIN = "vibest"

export const HOOK = `#!/bin/sh
# @vibest/harness-agy ${pkg.version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-\${VIBEST_CLI:-vibest}}" harness hook "$1" "${HARNESS_HEADER}: agy" "${USER_AGENT_HEADER}: vibest-agy/${pkg.version}" 2>&1
}
# Hooks carry no subagent marker: the first conversation this process reports is its own; agy's subagents are not.
own_conversation() {
  conversation=$(printf '%s' "$input" | tr '\\n' ' ' | sed -n 's/.*"conversationId" *: *"\\([^"]*\\)".*/\\1/p')
  [ -n "$conversation" ] || return 1
  seen="\${TMPDIR:-/tmp}/vibest-$(id -u)/agy-$VIBEST_SESSION_ID-\${VIBEST_PROCESS_ID:-\${VIBEST_PROCESS:-}}"
  mkdir -p -m 700 "\${seen%/*}"
  [ -s "$seen" ] || printf '%s' "$conversation" >"$seen"
  [ "$(cat "$seen")" = "$conversation" ]
}
case "\${1:-}" in
  guard)
    if [ -z "\${VIBEST_SESSION_ID:-}" ] || [ -z "\${VIBEST_PROJECT_ID:-}" ]; then cat >/dev/null; echo '{"decision":"allow"}'; exit 0; fi
    input=$(cat)
    # agy runs a tool whose hook fails or times out: a failed check answers deny itself.
    out=$(post /api/hook/agy/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      reason=$(printf '%s' "\${out:-vibest harness hook exited $rc}" | tr -cd '[:print:]' | tr -d '"\\\\')
      printf '{"decision":"deny","reason":"%s; the tool call is refused."}\\n' "$reason"
    fi
    ;;
  prompt)
    input=$(cat)
    if [ -n "\${VIBEST_SESSION_ID:-}" ] && [ -n "\${VIBEST_PROJECT_ID:-}" ] && own_conversation; then
      post /api/hook/agy/prompt "$input" >/dev/null
    fi
    echo '{}'
    ;;
  stop)
    input=$(cat)
    if [ -n "\${VIBEST_SESSION_ID:-}" ] && [ -n "\${VIBEST_PROJECT_ID:-}" ] && own_conversation; then
      post /api/hook/agy/execution-end "$input" >/dev/null
    fi
    echo '{"decision":"allow"}'
    ;;
esac
exit 0
`

const hook = (action: string) => [{ type: "command", command: `sh ./hook.sh ${action}`, timeout: 30 }]

export const files = {
  [`${PLUGIN}/plugin.json`]: `${JSON.stringify({ name: "vibest", version: pkg.version, description: pkg.description }, null, 2)}\n`,
  [`${PLUGIN}/hooks.json`]: `${JSON.stringify(
    {
      vibest: {
        enabled: true,
        SessionStart: hook("prompt"),
        PreInvocation: hook("prompt"),
        Stop: hook("stop"),
        PreToolUse: [{ matcher: "", hooks: hook("guard") }],
      },
    },
    null,
    2,
  )}\n`,
  [`${PLUGIN}/hook.sh`]: HOOK,
} satisfies Readonly<Record<string, string>>
