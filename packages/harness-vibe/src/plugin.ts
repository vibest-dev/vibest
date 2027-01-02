import { HARNESS_HEADER, USER_AGENT_HEADER } from "@vibest/schema/headers"

const hookScript = (version: string) => `#!/bin/sh
# @vibest/harness-vibe ${version}: posts hooks to vibest.sock through "$VIBEST_CLI_PATH" harness hook.
# Mistral Vibe reads a hook's output as its answer, so only the guard prints one.
post() {
  printf '%s' "$2" | "\${VIBEST_CLI_PATH:-vibest}" harness hook "$1" "${HARNESS_HEADER}: vibe" "${USER_AGENT_HEADER}: vibest-vibe/${version}" "content-type: \${3:-text/plain}" 2>&1
}
# Mistral Vibe runs no hook for a stopped turn; only its session store says so. A watcher follows the turn from its
# prompt until the store says how it ended.
turn_end() {
  grep -ho "\\"$2\\" *: *{\\"completedAt\\" *: *[0-9]*, *\\"startedAt\\" *: *[0-9]*, *\\"termination\\" *: *{[^}]*}" \\
    "$1"/journal/*.jsonl "$1"/generations/*/projection-state.json 2>/dev/null | head -n 1
}
watch_turn() {
  while kill -0 "$1" 2>/dev/null; do
    case "$(turn_end "$2" "$3")" in
      *'"outcome":'*'"cancelled"'*)
        post /api/hook/vibe/execution-end "{\\"hook_event_name\\":\\"turn_cancelled\\",\\"session_id\\":\\"$4\\",\\"parent_session_id\\":null}" >/dev/null
        return
        ;;
      ?*) return ;;
    esac
    sleep 0.5
  done
}
field() {
  printf '%s' "$input" | tr '\\n' ' ' | sed -n "s/.*\\"$1\\" *: *\\"\\([^\\"]*\\)\\".*/\\1/p"
}
if [ -z "\${VIBEST_SESSION_ID:-}" ]; then cat >/dev/null; exit 0; fi
input=$(cat)
case "\${1:-}" in
  guard)
    out=$(post /api/hook/vibe/guard "$input")
    rc=$?
    if [ "$rc" -eq 0 ] && [ -n "$out" ]; then
      printf '%s\\n' "$out"
      case "$out$input" in
        '{}'*'"tool_name": "ui.ask_user_question"'*) post /api/hook/vibe/request "$input" >/dev/null ;;
      esac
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
    case "$input" in
      *'"parent_session_id": null'*)
        session=$(field session_id)
        # Vibe kills a hook's process group when the hook ends, so the watcher gets its own before that.
        perl -e 'use POSIX; my $pid = fork; if (!$pid) { POSIX::setpgid(0, 0); exec @ARGV } POSIX::setpgid($pid, $pid)' \\
          sh "$0" watch "$(ps -o ppid= -p "$PPID" | tr -d ' ')" "$(field transcript_path)" \\
          "$(field turn_id)" "$session" </dev/null >/dev/null 2>&1
        ;;
    esac
    ;;
  watch)
    watch_turn "$2" "$3" "$4" "$5"
    ;;
  request)
    post /api/hook/vibe/request "$input" >/dev/null
    ;;
  end)
    post /api/hook/vibe/execution-end "$input" >/dev/null
    ;;
esac
exit 0
`

const HOOKS = [
  { type: "session_start", action: "start" },
  { type: "pre_agent", action: "prompt" },
  { type: "pre_tool", action: "guard", extra: "strict = true\n" },
  { type: "post_tool", action: "request", extra: 'match = "ui.ask_user_question"\n' },
  { type: "post_agent", action: "end" },
  { type: "notification", action: "end", extra: 'match = "turn_failed"\n' },
] as const

const hooksToml = HOOKS.map((hook) => {
  const command = `[ -z "\${VIBEST_SESSION_ID:-}" ] || sh "$PLUGIN_ROOT/hooks/vibest.sh" ${hook.action}`

  return `[[hooks]]\nname = "${hook.type}"\ntype = "${hook.type}"\ncommand = ${JSON.stringify(command)}\n${"extra" in hook ? hook.extra : ""}`
}).join("\n")

export const files = (version: string) => ({
  "plugin.json": `${JSON.stringify(
    {
      $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
      name: "vibest",
      version,
      description: "Reports a vibest session's work to vibestd and checks its tool calls; does nothing elsewhere",
      extensions: { "ai.mistral.vibe": { schemaVersion: 1 } },
    },
    null,
    2,
  )}\n`,
  "ai.mistral.vibe/hooks.toml": hooksToml,
  "hooks/vibest.sh": hookScript(version),
})
