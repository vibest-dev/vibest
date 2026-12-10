import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

import pkg from "../package.json" with { type: "json" }

export const HOOK = `#!/bin/sh
# @vibest/harness-codex ${pkg.version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-\${VIBEST_CLI:-vibest}}" harness hook "$1" "${HARNESS_HEADER}: codex" "${USER_AGENT_HEADER}: vibest-codex/${pkg.version}" "content-type: \${3:-text/plain}" 2>&1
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
  stop)
    post /api/hook/codex/execution-end "$input" >/dev/null
    ;;
esac
exit 0
`

export const files = { "hooks/vibest.sh": HOOK } satisfies Readonly<Record<string, string>>
