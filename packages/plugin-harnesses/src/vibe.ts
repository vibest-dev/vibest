import type { Harness } from "@vibest/plugin/builtin"
import { Effect, Predicate, type Schema } from "effect"

import { vibeLimit } from "./limit.ts"
import { noProvider, opt } from "./models.ts"
import { record, text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"
import { vibeRequest } from "./typed-request.ts"

export const vibeSetup: Harness.Setup = {
  configDirEnv: "VIBE_HOME",
  description:
    "Link vibest's plugin into Mistral Vibe. Its hooks report a vibest session's work to vibestd, check its tool calls, and do nothing outside vibest sessions; Vibe lists it in every session",
  file: ({ userHome, configDir }) => `${configDir || `${userHome}/.vibe`}/plugins/vibest`,
  link: true,
}

const ownTurn = (event: Schema.JsonObject) => event.parent_session_id === null

const FAILED = "Vibe's turn failed: "

export const vibeExecutionEnd = (event: Schema.JsonObject) => {
  if (!ownTurn(event)) return Effect.succeed(undefined)
  const conversation = text(event.session_id)
  const at = { ...(conversation !== undefined && { harnessSessionId: conversation }) }

  if (event.hook_event_name === "post_agent") return Effect.succeed({ reply: text(event.response_text) ?? "", ...at })

  if (event.hook_event_name === "turn_cancelled") return Effect.succeed({ reply: "", interrupted: true, ...at })

  if (event.notification_type !== "turn_failed") return Effect.succeed(undefined)
  const message = text(event.message) ?? ""
  const failure = message.startsWith(FAILED) ? message.slice(FAILED.length) : message
  const limit = vibeLimit(failure)

  return Effect.succeed({ reply: "", failure, ...(limit !== undefined && { limit }), ...at })
}

const vibeToolCall = claudeToolCall({
  shell: new Set(["file_system.bash"]),
  command: "command",
  cwd: "cwd",
  files: new Map([
    ["file_system.read_file", "Read"],
    ["file_system.write_file", "Write"],
    ["file_system.edit", "Edit"],
  ]),
  paths: ["file_path"],
})

export const vibeGuardCall = (event: Schema.JsonObject) =>
  vibeToolCall(event.cwd, event.tool_name, record(event.tool_input)) ?? event

export const vibe: Harness.HarnessDefinition = {
  id: "vibe",
  binary: "vibe",
  delivery: "typed",
  promptStartsTurn: true,
  ownHarnessSessionId: true,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc"], questionKeys: () => ["esc", "esc"] },
  restoredPromptKeys: ["ctrl+c"],
  promptArgs: ["--"],
  setup: vibeSetup,
  version: { min: "3.2.10" },
  checkProvider: noProvider("vibe"),
  launchArgs: (i) => [
    "--auto-approve",
    "--trust",
    ...(i.harnessSessionId ? [i.resume ? "--resume" : "--session-id", i.harnessSessionId] : []),
    ...opt("--model", i.model),
  ],
  harnessSessionIdOf: (event) => (ownTurn(event) ? text(event.session_id) : undefined),
  prompt: (event) =>
    event.hook_event_name === "pre_agent" &&
    ownTurn(event) &&
    event.input_kind === "user" &&
    Predicate.isString(event.prompt) &&
    event.prompt.trim()
      ? { text: event.prompt }
      : undefined,
  executionEnd: vibeExecutionEnd,
  request: (event) => Effect.succeed(vibeRequest(event)),
  guardCall: vibeGuardCall,
  guardAnswer: (reason) => (reason ? { decision: "deny", reason } : {}),
}
