import type { Harness } from "@vibest/plugin/effect"
import { Predicate, type Schema } from "effect"

import { noProvider, opt } from "./models.ts"
import { parseJson, record, text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"

export const codexModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const models = record(parseJson(lines.find((line) => line.startsWith("{"))))?.models

  if (!Array.isArray(models)) return undefined

  return models.flatMap((model) => {
    const m = record(model)

    return Predicate.isString(m?.slug) && m.visibility === "list"
      ? [
          {
            model: m.slug,
            ...(Predicate.isString(m.display_name) && { name: m.display_name }),
            ...(Predicate.isString(m.description) && { description: m.description }),
            default: false,
          },
        ]
      : []
  })
}

const HOOKS = {
  SessionStart: "start",
  UserPromptSubmit: "prompt",
  PreToolUse: "guard",
  Stop: "stop",
  Interrupt: "stop",
} as const

export const codexHooks = (pluginDir: string) =>
  Object.entries(HOOKS).flatMap(([event, action]) => {
    const command = JSON.stringify(`sh '${pluginDir}/hooks/vibest.sh' ${action}`)
    const guard = event === "PreToolUse" ? 'matcher="*",' : ""
    const failure = event === "PreToolUse" ? ',onFailure="block"' : ""

    return ["-c", `hooks.${event}=[{${guard}hooks=[{type="command",command=${command},timeout=30${failure}}]}]`]
  })

const ownTurn = (event: Schema.JsonObject) => event.agent_id === undefined || event.agent_id === null

export const codexExecutionEnd = (event: Schema.JsonObject) => {
  if (!ownTurn(event)) return undefined
  const harnessSessionId = text(event.session_id)

  const at = {
    ...(harnessSessionId !== undefined && { harnessSessionId }),
    ...(Predicate.isNumber(event.executionId) && { executionId: event.executionId }),
  }

  switch (event.hook_event_name) {
    case "Stop":
      return { reply: text(event.last_assistant_message) ?? "", ...at }
    case "Interrupt":
      return { reply: "", interrupted: true, ...at }
    default:
      return undefined
  }
}

const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/m

const codexToolCall = claudeToolCall({
  shell: new Set(["Bash"]),
  command: "command",
  cwd: "workdir",
  files: new Map([["apply_patch", "Edit"]]),
  paths: ["path"],
})

export const codexGuardCall = (event: Schema.JsonObject) => {
  const patch = event.tool_name === "apply_patch" ? text(record(event.tool_input)?.command) : undefined
  const path = patch === undefined ? undefined : PATCH_FILE.exec(patch)?.[1]

  return codexToolCall(event.cwd, event.tool_name, path === undefined ? event.tool_input : { path })
}

export const codex: Harness.HarnessDefinition = {
  id: "codex",
  binary: "codex",
  delivery: "typed",
  ownHarnessSessionId: false,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc"] },
  promptArgs: ["--"],
  ready: "runtime",
  version: { min: "0.175.0", update: ["codex", "update"] },
  checkProvider: noProvider("codex"),
  launchArgs: (i) => [
    ...(i.resume && i.harnessSessionId ? ["resume", i.harnessSessionId] : []),
    "--no-daemon",
    "--dangerously-bypass-approvals-and-sandbox",
    "--dangerously-bypass-hook-trust",
    "-c",
    "check_for_update_on_startup=false",
    "-c",
    `projects={${JSON.stringify(i.worktreeDir)}={trust_level="trusted"}}`,
    ...codexHooks(i.pluginDir),
    "--add-dir",
    i.projectDir,
    ...(i.scratchpadDir ? ["--add-dir", i.scratchpadDir] : []),
    ...opt("-m", i.model),
  ],
  models: { args: () => ["debug", "models"], answer: codexModels },
  harnessSessionIdOf: (event) => text(event.session_id),
  prompt: (event) =>
    event.hook_event_name === "UserPromptSubmit" &&
    ownTurn(event) &&
    Predicate.isString(event.prompt) &&
    event.prompt.trim()
      ? { text: event.prompt }
      : undefined,
  executionEnd: codexExecutionEnd,
  guardCall: codexGuardCall,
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
