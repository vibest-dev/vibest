import type { Harness } from "@vibest/plugin/builtin"
import { Effect, type Schema } from "effect"

import { kimiLimit } from "./limit.ts"
import { noProvider, opt } from "./models.ts"
import { parseJson, record, text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"

const ownTurn = (event: Schema.JsonObject) => event.agent_id === "main"

const said = (prompt: Schema.Json | undefined) =>
  Array.isArray(prompt) ? prompt.flatMap((part) => text(record(part)?.text) ?? []).join("\n") : ""

export const kimiExecutionEnd = (event: Schema.JsonObject) => {
  if (!ownTurn(event)) return undefined
  const conversation = text(event.session_id)
  const at = { ...(conversation !== undefined && { harnessSessionId: conversation }) }

  switch (event.hook_event_name) {
    case "Stop":
      return { reply: text(event.response_text) ?? "", ...at }
    case "Interrupt":
      return { reply: "", interrupted: true, ...at }
    case "StopFailure": {
      const failure = text(event.error_message) ?? text(event.error_type) ?? "unknown"
      const limit = kimiLimit(failure, event.error_type)

      return { reply: "", failure, ...(limit !== undefined && { limit }), ...at }
    }

    default:
      return undefined
  }
}

const kimiToolCall = claudeToolCall({
  shell: new Set(["Bash"]),
  command: "command",
  cwd: "cwd",
  files: new Map([
    ["Read", "Read"],
    ["Write", "Write"],
    ["Edit", "Edit"],
    ["Grep", "Grep"],
    ["Glob", "Glob"],
  ]),
  paths: ["path"],
})

export const kimiGuardCall = (event: Schema.JsonObject) =>
  kimiToolCall(event.cwd, event.tool_name, event.tool_input) ?? event

const ENTRY = "vibest"

export const kimiSetup: Harness.Setup = {
  description:
    "Register vibest's plugin with Kimi Code. Its hooks report a vibest session's work to vibestd and act only inside vibest sessions",
  configDirEnv: "KIMI_CODE_HOME",
  file: ({ userHome, configDir }) => `${configDir ?? `${userHome}/.kimi-code`}/plugins/installed.json`,
  edit: (current, { pluginDir }) => {
    const config = current === undefined ? { version: 1, plugins: [] } : record(parseJson(current))
    const plugins = config?.plugins

    if (!Array.isArray(plugins))
      return { reason: "it does not hold a list of plugins; fix it, then run vibest harness setup kimi" }

    if (plugins.some((entry) => record(entry)?.id === ENTRY && record(entry)?.root === pluginDir)) return undefined

    const entry = {
      id: ENTRY,
      root: pluginDir,
      source: "local-path",
      enabled: true,
      installedAt: new Date().toISOString(),
    }

    const others = plugins.filter((other) => record(other)?.id !== ENTRY)

    return { after: `${JSON.stringify({ ...config, plugins: [...others, entry] }, null, 2)}\n` }
  },
}

const INPUT_BOX = /^\s*│ >\s*│\s*$/m

export const kimiTakesFirstMessage = (screen: string) =>
  INPUT_BOX.test(screen) && !screen.includes("Preparing Kimi Code")

export const kimi: Harness.HarnessDefinition = {
  id: "kimi",
  binary: "kimi",
  delivery: "typed",
  ownHarnessSessionId: false,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc"] },
  asksForPlan: (event) => event.tool_name === "ExitPlanMode",
  unreported: ["/compact", "/plan"],
  promptArgs: [],
  takesFirstMessage: Effect.succeed((pane) => Effect.map(pane.screen, kimiTakesFirstMessage)),
  version: { min: "2.12.0" },
  checkProvider: noProvider("kimi"),
  launchArgs: (i) => [
    ...(i.resume && i.harnessSessionId ? ["-S", i.harnessSessionId] : []),
    "--auto",
    ...opt("-m", i.model),
  ],
  launchEnv: () => ({ KIMI_CODE_TRUST_WORKSPACE: "1", KIMI_CODE_NO_AUTO_UPDATE: "1" }),
  setup: kimiSetup,
  harnessSessionIdOf: (event) => text(event.session_id),
  prompt: (event) => {
    if (event.hook_event_name !== "UserPromptSubmit" || !ownTurn(event)) return undefined
    const prompt = said(event.prompt)

    return prompt.trim() ? { text: prompt } : undefined
  },
  executionEnd: (event) => Effect.succeed(kimiExecutionEnd(event)),
  guardCall: kimiGuardCall,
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
