import type { Harness } from "@vibest/plugin/effect"
import { Predicate, type Schema } from "effect"

import { noProvider, opt } from "./models.ts"
import { record } from "./subscriptions/index.ts"

const MODEL_LINE = /^\s*(\*\s+)?(\S+)(?:\s+\(([^)]*)\))?$/

export const grokModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const start = lines.findIndex((line) => line.trim() === "Available models:")

  if (start < 0) return undefined

  return lines.slice(start + 1).flatMap((line) => {
    const m = MODEL_LINE.exec(line)

    return m ? [{ model: m[2]!, default: m[1] !== undefined || m[3] === "default" }] : []
  })
}

const text = (value: Schema.Json | undefined) => (Predicate.isString(value) && value !== "" ? value : undefined)

const detailed = (kind: string, details: string | undefined) => (details ? `${kind}: ${details}` : kind)

export const grokExecutionEnd = (event: Schema.JsonObject) => {
  if (event.subagentType !== undefined && event.subagentType !== null) return undefined
  const conversation = text(event.sessionId)
  const reply = text(event.lastAssistantMessage) ?? ""
  const at = { ...(conversation !== undefined && { conversation }) }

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

const FILE_TOOLS = new Map([
  ["read_file", "Read"],
  ["search_replace", "Edit"],
  ["hashline_edit", "Edit"],
  ["StrReplace", "Edit"],
  ["write", "Write"],
  ["Write", "Write"],
  ["list_dir", "LS"],
  ["grep", "Grep"],
])

const PATH_KEYS = ["file_path", "path", "target_file", "target_directory", "directory"]

export const grokGuardCall = (event: Schema.JsonObject) => {
  const name = event.toolName
  const input = record(event.toolInput) ?? {}
  const at = { ...(event.cwd !== undefined && { cwd: event.cwd }) }

  if (name === "run_terminal_command" || name === "Shell") {
    const cwd = text(input.cwd)
    const command = input.command

    return { ...at, tool_name: "Bash", tool_input: { ...(command !== undefined && { command }), ...(cwd && { cwd }) } }
  }

  const tool = Predicate.isString(name) ? FILE_TOOLS.get(name) : undefined

  if (tool === undefined) return undefined
  const path = PATH_KEYS.map((key) => text(input[key])).find((value) => value !== undefined)

  return { ...at, tool_name: tool, tool_input: path === undefined ? {} : { path } }
}

export const grok: Harness.HarnessDefinition = {
  id: "grok",
  binary: "grok",
  delivery: "typed",
  ownSessionId: true,
  systemPromptInPrompt: true,
  interruptKey: "ctrl+c",
  clearKeys: ["esc", "esc"],
  promptArgs: ["--"],
  ready: "runtime",
  checkProvider: noProvider("grok"),
  launchArgs: (i) => [
    "--no-leader",
    ...(i.sessionId === null ? [] : i.resume ? ["-r", i.sessionId] : ["-s", i.sessionId]),
    "--always-approve",
    "--add-dir",
    i.projectDir,
    ...(i.scratchpadDir ? ["--add-dir", i.scratchpadDir] : []),
    "--plugin-dir",
    i.pluginDir,
    ...opt("--model", i.model),
  ],
  models: { args: () => ["models"], answer: grokModels },
  conversationOf: (event) => text(event.sessionId),
  userPrompt: (event) =>
    event.hook_event_name === "UserPromptSubmit" && Predicate.isString(event.prompt) && event.prompt.trim()
      ? { text: event.prompt }
      : undefined,
  executionEnd: grokExecutionEnd,
  guardCall: grokGuardCall,
  guardAnswer: (reason) => (reason ? { decision: "deny", reason } : { decision: "allow" }),
}
