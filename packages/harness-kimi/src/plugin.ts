import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

import pkg from "../package.json" with { type: "json" }

// Kimi Code runs a tool whose hook fails with anything but exit 2.
const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-kimi ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: kimi" "${USER_AGENT_HEADER}: vibest-kimi/${version}" "content-type: \${3:-text/plain}" 2>&1
}
if [ -z "\${VIBEST_SESSION_ID:-}" ]; then cat >/dev/null; exit 0; fi
input=$(cat)
case "\${1:-}" in
  guard)
    out=$(post /api/hook/kimi/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      printf '%s; the tool call is refused.\\n' "\${out:-vibest harness hook exited $rc}" >&2
      exit 2
    fi
    ;;
  start)
    post /api/hook/kimi/prompt "$input" >/dev/null
    post /api/hook/kimi/ready '{}' 'application/json' >/dev/null
    ;;
  prompt)
    post /api/hook/kimi/prompt "$input" >/dev/null
    ;;
  end)
    post /api/hook/kimi/execution-end "$input" >/dev/null
    ;;
esac
exit 0
`

const HOOKS = {
  SessionStart: "start",
  UserPromptSubmit: "prompt",
  PreToolUse: "guard",
  Stop: "end",
  StopFailure: "end",
  Interrupt: "end",
} as const

// Hooks run with this folder as their working directory.
export const files = (version: string) => ({
  "kimi.plugin.json": `${JSON.stringify(
    {
      name: "vibest",
      version,
      description: pkg.description,
      hooks: Object.entries(HOOKS).map(([event, action]) => ({ event, command: `sh ./hook.sh ${action}`, timeout: 30 })),
    },
    null,
    2,
  )}\n`,
  "hook.sh": hookScript(version),
})
