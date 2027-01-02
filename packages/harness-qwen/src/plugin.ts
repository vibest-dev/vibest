import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-qwen ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
[ -n "\${VIBEST_SESSION_ID:-}" ] || exit 0
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: qwen" "${USER_AGENT_HEADER}: vibest-qwen/${version}" "content-type: \${3:-text/plain}" 2>&1
}
# Qwen Code reports nothing when a turn is cancelled, only that it waits for input again: this file stands while a turn runs.
turn="\${TMPDIR:-/tmp}/vibest-$(id -u)/qwen-$VIBEST_SESSION_ID-\${VIBEST_PROCESS_ID:-}"
input=$(cat)
case "\${1:-}" in
  guard)
    out=$(post /api/hook/qwen/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
    else
      reason=$(printf '%s' "\${out:-vibest harness hook exited $rc}" | tr -cd '[:print:]' | tr -d '"\\\\')
      printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s; the tool call is refused."}}\\n' "$reason"
    fi
    ;;
  start) post /api/hook/qwen/ready '{}' 'application/json' >/dev/null ;;
  prompt)
    mkdir -p -m 700 "\${turn%/*}"
    echo "$$" >"$turn"
    post /api/hook/qwen/prompt "$input" >/dev/null
    ;;
  request) post /api/hook/qwen/request "$input" >/dev/null ;;
  stop)
    rm -f "$turn"
    post /api/hook/qwen/execution-end "$input" >/dev/null
    ;;
  idle)
    # The notification may end only the turn it was sent for: a later prompt can arrive while this waits.
    # StopFailure is not awaited by Qwen Code, so the idle notification of a failed turn can run beside it.
    sent=$(cat "$turn" 2>/dev/null)
    sleep 1
    if [ -n "$sent" ] && [ "$(cat "$turn" 2>/dev/null)" = "$sent" ] && rm "$turn" 2>/dev/null; then
      post /api/hook/qwen/execution-end "$input" >/dev/null
    fi
    ;;
esac
exit 0
`

const hook = (action: string) => ({
  type: "command",
  command: `sh "$(dirname "$QWEN_CODE_SYSTEM_SETTINGS_PATH")/vibest.sh" ${action}`,
  timeout: 30,
})

const on = (action: string) => [{ hooks: [hook(action)] }]

const question = { matcher: "ask_user_question", hooks: [hook("request")] }

export const files = (version: string) => ({
  "settings.json": `${JSON.stringify(
    {
      $version: 4,
      security: { folderTrust: { enabled: false } },
      hooks: {
        SessionStart: on("start"),
        UserPromptSubmit: on("prompt"),
        PreToolUse: [{ hooks: [{ ...hook("guard"), onFailure: "block" }] }, question],
        PostToolUse: [question],
        PostToolUseFailure: [question],
        Stop: on("stop"),
        StopFailure: on("stop"),
        Notification: [{ matcher: "idle_prompt", hooks: [hook("idle")] }],
      },
    },
    null,
    2,
  )}\n`,
  "vibest.sh": hookScript(version),
})
