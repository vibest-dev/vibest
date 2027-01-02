import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-vibe ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
# Mistral Vibe reads a hook's output as its answer, so only the guard prints one.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: vibe" "${USER_AGENT_HEADER}: vibest-vibe/${version}" "content-type: \${3:-text/plain}" 2>&1
}
if [ -z "\${VIBEST_SESSION_ID:-}" ]; then cat >/dev/null; exit 0; fi
input=$(cat)
case "\${1:-}" in
  guard)
    out=$(post /api/hook/vibe/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      reason=$(printf '%s' "\${out:-vibest harness hook exited $rc}" | tr -cd '[:print:]' | tr -d '"\\\\')
      printf '{"decision":"deny","reason":"%s; the tool call is refused."}\\n' "$reason"
    fi
    ;;
  start)
    post /api/hook/vibe/ready '{}' 'application/json' >/dev/null
    ;;
  prompt)
    post /api/hook/vibe/prompt "$input" >/dev/null
    ;;
  end)
    post /api/hook/vibe/execution-end "$input" >/dev/null
    ;;
esac
exit 0
`

export const files = (version: string) => ({ "hooks/vibest.sh": hookScript(version) })
