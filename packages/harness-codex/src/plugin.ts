import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-codex ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: codex" "${USER_AGENT_HEADER}: vibest-codex/${version}" "content-type: \${3:-text/plain}" 2>&1
}
# Codex writes that the turn ended only once every pipe of this hook is closed, and vibestd waits for that
# line. The subshell keeps dash from holding a copy of them.
end_later() {
  ( post /api/hook/codex/execution-end "$input" ) </dev/null >/dev/null 2>&1 &
}
if [ -z "\${VIBEST_SESSION_ID:-}" ]; then cat >/dev/null; exit 0; fi
input=$(cat)
case "\${1:-}" in
  guard)
    out=$(post /api/hook/codex/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      reason=$(printf '%s' "\${out:-vibest harness hook exited $rc}" | tr -cd '[:print:]' | tr -d '"\\\\')
      printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s; the tool call is refused."}}\\n' "$reason"
    fi
    ;;
  start)
    post /api/hook/codex/prompt "$input" >/dev/null
    post /api/hook/codex/ready '{}' 'application/json' >/dev/null
    ;;
  prompt)
    post /api/hook/codex/prompt "$input" >/dev/null
    ;;
  end)
    end_later
    ;;
  model)
    case "$input" in *'"status":"failed"'*) end_later ;; esac
    ;;
esac
exit 0
`

export const files = (version: string) => ({ "hooks/vibest.sh": hookScript(version) })
