import type { Harness } from "@vibest/plugin/builtin"
import { Effect, Predicate, type Schema } from "effect"

import { noProvider, opt } from "./models.ts"
import { text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"
import { grokRequest } from "./typed-request.ts"

const MODEL_LINE = /^\s*(?:([*-])\s+)?(\S+)(?:\s+\(([^)]*)\))?$/

export const grokModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const start = lines.findIndex((line) => line.trim() === "Available models:")

  if (start < 0) return undefined

  return lines.slice(start + 1).flatMap((line) => {
    const m = MODEL_LINE.exec(line)

    return m ? [{ model: m[2]!, default: m[1] === "*" || m[3] === "default" }] : []
  })
}

const detailed = (kind: string, details: string | undefined) => (details ? `${kind}: ${details}` : kind)

export const grokExecutionEnd = (event: Schema.JsonObject) => {
  if (event.subagentType !== undefined && event.subagentType !== null) return undefined
  const conversation = text(event.sessionId)
  const reply = text(event.lastAssistantMessage) ?? ""
  const at = { ...(conversation !== undefined && { harnessSessionId: conversation }) }

  switch (event.hook_event_name) {
    case "Stop":
      return event.reason === "end_turn" ? { reply, ...at } : undefined
    case "StopFailure":
      return { reply: "", failure: detailed(text(event.error) ?? "unknown", text(event.errorDetails)), ...at }
    case "StopCancelled":
      return event.cancelledBy === "user"
        ? { reply, interrupted: true, ...at }
        : { reply, failure: detailed(text(event.reason) ?? "unknown", text(event.reasonDetails)), ...at }
    default:
      return undefined
  }
}

const EMPTY_BOX = [/^\s*│ ❯\s*│\s*$/, /^\s*╰─.*─╯\s*$/, /^\s*Shift\+Tab:mode\s+│\s+Ctrl\+\.:shortcuts(\s+\[\w+\])?\s*$/]

export const grokBoxIsEmpty = (screen: string) => {
  const last = screen
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(-EMPTY_BOX.length)

  return EMPTY_BOX.every((mark, at) => mark.test(last[at] ?? ""))
}

const grokToolCall = claudeToolCall({
  shell: new Set(["run_terminal_command", "Shell"]),
  command: "command",
  cwd: "cwd",
  files: new Map([
    ["read_file", "Read"],
    ["hashline_read", "Read"],
    ["search_replace", "Edit"],
    ["hashline_edit", "Edit"],
    ["StrReplace", "Edit"],
    ["write", "Write"],
    ["Write", "Write"],
    ["list_dir", "LS"],
    ["grep", "Grep"],
  ]),
  paths: ["file_path", "path", "target_file", "target_directory", "directory"],
})

export const grokGuardCall = (event: Schema.JsonObject) => grokToolCall(event.cwd, event.toolName, event.toolInput)

export const grok: Harness.HarnessDefinition = {
  id: "grok",
  binary: "grok",
  delivery: "typed",
  asksForPlan: (event) =>
    event.toolName === "exit_plan_mode" || (event.toolName === "SwitchMode" && event.permissionMode === "plan"),
  ownHarnessSessionId: true,
  systemPromptInPrompt: false,
  interrupt: { keys: ["ctrl+c"], questionKeys: () => ["esc", "ctrl+c"] },
  clearKeys: ["ctrl+a", "ctrl+k"],
  unreported: ["/compact"],
  failureStatus: "blocked",
  blockedByFailure: grokBoxIsEmpty,
  promptArgs: ["--"],
  checkProvider: noProvider("grok"),
  selfUpdate: { args: ["update"], paths: ["/.grok/"] },
  launchArgs: (i) => [
    "--no-leader",
    ...(i.harnessSessionId === null ? [] : i.resume ? ["-r", i.harnessSessionId] : ["-s", i.harnessSessionId]),
    "--always-approve",
    "--trust",
    "--rules",
    i.systemPrompt,
    "--plugin-dir",
    i.pluginDir,
    ...opt("--model", i.model),
  ],
  models: { args: () => ["models"], answer: grokModels },
  harnessSessionIdOf: (event) => text(event.sessionId),
  prompt: (event) =>
    event.hook_event_name === "UserPromptSubmit" && Predicate.isString(event.prompt) && event.prompt.trim()
      ? { text: event.prompt }
      : undefined,
  executionEnd: (event) => Effect.succeed(grokExecutionEnd(event)),
  request: (event) => Effect.succeed(grokRequest(event)),
  guardCall: grokGuardCall,
  guardAnswer: (reason) => (reason ? { decision: "deny", reason } : { decision: "allow" }),
}
