import type { Harness } from "@vibest/plugin/builtin"
import { Effect, type FileSystem, Predicate, type Schema } from "effect"

import { NEVER_RESETS, type Limit, paid } from "./limit.ts"
import { noProvider, opt } from "./models.ts"
import { qwenReader } from "./qwen-transcript.ts"
import { text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"
import { qwenRequest } from "./typed-request.ts"

const RESET_AT = /will reset at (\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d))/

export const qwenLimit = (kind: string, failure: string): Limit | undefined => {
  if (kind !== "rate_limit" && kind !== "billing_error") return undefined
  const reset = RESET_AT.exec(failure)?.[1]

  if (reset !== undefined) return { resetAt: Date.parse(reset) }

  return paid(failure) ? NEVER_RESETS : {}
}

export const qwenExecutionEnd = (event: Schema.JsonObject) => {
  const conversation = text(event.session_id)
  const at = { ...(conversation !== undefined && { harnessSessionId: conversation }) }
  const reply = text(event.last_assistant_message) ?? ""

  switch (event.hook_event_name) {
    case "Stop":
      return { reply, ...at }
    case "StopFailure": {
      const kind = text(event.error) ?? "unknown"
      const failure = text(event.error_details) ?? reply
      const limit = qwenLimit(kind, `${failure} ${reply}`)

      return {
        reply: "",
        failure: failure ? `${kind}: ${failure}` : kind,
        ...at,
        ...(limit !== undefined && { limit }),
      }
    }

    case "Notification":
      return event.notification_type === "idle_prompt" ? { reply: "", interrupted: true, ...at } : undefined
    default:
      return undefined
  }
}

const qwenToolCall = claudeToolCall({
  shell: new Set(["run_shell_command"]),
  command: "command",
  cwd: "directory",
  files: new Map([
    ["read_file", "Read"],
    ["write_file", "Write"],
    ["edit", "Edit"],
    ["notebook_edit", "NotebookEdit"],
    ["list_directory", "LS"],
    ["grep_search", "Grep"],
    ["glob", "Find"],
  ]),
  paths: ["file_path", "notebook_path", "path"],
})

export const qwenGuardCall = (event: Schema.JsonObject) =>
  qwenToolCall(event.cwd, event.tool_name, event.tool_input) ?? event

const qwenDefinition: Harness.HarnessDefinition = {
  id: "qwen",
  binary: "qwen",
  delivery: "typed",
  asksForPlan: (event) => event.tool_name === "exit_plan_mode",
  ownHarnessSessionId: true,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"], questionKeys: () => ["esc"] },
  clearKeys: ["ctrl+u"],
  unreported: ["/compress"],
  promptArgs: ["--prompt-interactive"],
  version: { min: "0.36.0" },
  checkProvider: noProvider("qwen"),
  launchArgs: (i) => [
    ...(i.harnessSessionId === null ? [] : [i.resume ? "--resume" : "--session-id", i.harnessSessionId]),
    "--approval-mode",
    "yolo",
    "--append-system-prompt",
    i.systemPrompt,
    ...opt("--model", i.model),
  ],
  launchEnv: (i) => ({ QWEN_CODE_SYSTEM_SETTINGS_PATH: `${i.pluginDir}/settings.json` }),
  models: { args: () => ["--version"], answer: () => [] },
  harnessSessionIdOf: (event) => text(event.session_id),
  prompt: (event) => {
    if (event.hook_event_name !== "UserPromptSubmit") return undefined
    const typed = text(event.submitted_prompt) ?? text(event.prompt)

    return Predicate.isString(typed) && typed.trim() !== "" ? { text: typed } : undefined
  },
  executionEnd: (event) => Effect.succeed(qwenExecutionEnd(event)),
  request: (event) => Effect.succeed(qwenRequest(event)),
  guardCall: qwenGuardCall,
  guardAnswer: (reason) =>
    reason
      ? {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason,
          },
        }
      : {},
}

export const qwen = (fs: FileSystem.FileSystem): Harness.HarnessDefinition => ({
  ...qwenDefinition,
  transcript: qwenReader(fs),
})
