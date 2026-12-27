import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

import pkg from "../package.json" with { type: "json" }

export const PLUGIN = "vibest"

const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-agy ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: agy" "${USER_AGENT_HEADER}: vibest-agy/${version}" 2>&1
}
# Hooks carry no subagent marker: the first conversation this process reports is its own, and so is one that starts while
# that one rests (/clear). A subagent starts during a turn.
own_conversation() {
  conversation=$(printf '%s' "$input" | tr '\\n' ' ' | sed -n 's/.*"conversationId" *: *"\\([^"]*\\)".*/\\1/p')
  [ -n "$conversation" ] || return 1
  seen="\${TMPDIR:-/tmp}/vibest-$(id -u)/agy-$VIBEST_SESSION_ID-$VIBEST_PROCESS_ID"
  mkdir -p -m 700 "\${seen%/*}"
  if [ -e "$seen.rests" ]; then
    case "$input" in *'"SessionStart"'*) rm -f "$seen" ;; esac
  fi
  [ -s "$seen" ] || printf '%s' "$conversation" >"$seen"
  [ "$(cat "$seen")" = "$conversation" ]
}
case "\${1:-}" in
  guard)
    if [ -z "\${VIBEST_SESSION_ID:-}" ]; then cat >/dev/null; echo '{"decision":"allow"}'; exit 0; fi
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
    if [ -n "\${VIBEST_SESSION_ID:-}" ] && own_conversation; then
      rm -f "$seen.rests"
      post /api/hook/agy/prompt "$input" >/dev/null
    fi
    echo '{}'
    ;;
  request)
    input=$(cat)
    if [ -n "\${VIBEST_SESSION_ID:-}" ] && own_conversation; then
      post /api/hook/agy/request "$input" >/dev/null
    fi
    echo '{}'
    ;;
  stop)
    input=$(cat)
    if [ -n "\${VIBEST_SESSION_ID:-}" ] && own_conversation; then
      : >"$seen.rests"
      post /api/hook/agy/execution-end "$input" >/dev/null
    fi
    echo '{"decision":"allow"}'
    ;;
esac
exit 0
`

const hook = (action: string) => [{ type: "command", command: `sh ./hook.sh ${action}`, timeout: 30 }]

const question = { matcher: "ask_question", hooks: hook("request") }

export const files = (version: string) => ({
  [`${PLUGIN}/plugin.json`]: `${JSON.stringify({ name: "vibest", version: version, description: pkg.description }, null, 2)}\n`,
  [`${PLUGIN}/hooks.json`]: `${JSON.stringify(
    {
      vibest: {
        enabled: true,
        SessionStart: hook("prompt"),
        PreInvocation: hook("prompt"),
        Stop: hook("stop"),
        PreToolUse: [{ matcher: "", hooks: hook("guard") }, question],
        PostToolUse: [question],
      },
    },
    null,
    2,
  )}\n`,
  [`${PLUGIN}/hook.sh`]: hookScript(version),
})
