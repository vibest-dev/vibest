import pkg from "../package.json" with { type: "json" }

export const HOOK = `#!/bin/sh
# @vibest/harness-cursor ${pkg.version}: posts hooks to vibest.sock through "$VIBEST_CLI" harness hook.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI:-vibest}" harness hook "$1" "vibest-harness: cursor" "vibest-plugin-version: ${pkg.version}" "content-type: \${3:-text/plain}" 2>&1
}
if [ -z "\${VIBEST_SESSION_ID:-}" ] || [ -z "\${VIBEST_PROJECT_ID:-}" ]; then
  cat >/dev/null
  # preToolUse runs fail-closed, where no answer refuses: outside vibest, allow (it grants no approval).
  [ "\${1:-}" = guard ] && echo '{"permission":"allow"}'
  exit 0
fi
input=$(cat)
case "\${1:-}" in
  guard)
    out=$(post /api/hook/cursor/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
      exit 0
    fi
    printf '%s; the tool call is refused.\\n' "\${out:-vibest harness hook exited $rc}" >&2
    exit 2
    ;;
  prompt)
    post /api/hook/cursor/prompt "$input" >/dev/null || exit 1
    ;;
  stop)
    post /api/hook/cursor/execution-end "$input" >/dev/null || exit 1
    ;;
  ready)
    post /api/hook/ready '{}' application/json >/dev/null || exit 1
    ;;
esac
exit 0
`

const hook = (action: string) => ({ command: `sh ./hooks/vibest.sh ${action}` })

export const files = {
  ".cursor-plugin/plugin.json": `${JSON.stringify({ name: "vibest", version: pkg.version, description: pkg.description }, null, 2)}\n`,
  "hooks/hooks.json": `${JSON.stringify(
    {
      version: 1,
      hooks: {
        sessionStart: [hook("prompt"), hook("ready")],
        preToolUse: [{ ...hook("guard"), failClosed: true }],
        beforeSubmitPrompt: [hook("prompt")],
        afterAgentThought: [hook("prompt")],
        postToolUse: [hook("prompt")],
        afterAgentResponse: [hook("stop")],
      },
    },
    null,
    2,
  )}\n`,
  "hooks/vibest.sh": HOOK,
} satisfies Readonly<Record<string, string>>
