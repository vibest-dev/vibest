import type { Harness } from "@vibest/plugin/builtin"
import { Effect, Predicate, type Schema } from "effect"

import { vibeLimit } from "./limit.ts"
import { noProvider, opt } from "./models.ts"
import { record, text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"

const HOOKS = [
  { name: "session_start", action: "start" },
  { name: "pre_agent", action: "prompt" },
  { name: "pre_tool", action: "guard", extra: "strict = true\n" },
  { name: "post_agent", action: "end" },
  { name: "notification", action: "end", extra: 'match = "turn_failed"\n' },
] as const

// Mistral Vibe loads no hooks for one start, so they stand in the person's own hooks.toml. The test in front
// makes them do nothing outside a vibest session, also once the script is gone.
const blocksOf = (pluginDir: string) =>
  HOOKS.map((hook) => {
    const command = `[ -z "\${VIBEST_SESSION_ID:-}" ] || sh '${pluginDir}/hooks/vibest.sh' ${hook.action}`

    return `[[hooks]]\nname = "vibest_${hook.name}"\ntype = "${hook.name}"\ncommand = ${JSON.stringify(command)}\n${"extra" in hook ? hook.extra : ""}`
  })

export const vibeSetup = (vibeHome: string | undefined): Harness.Setup => ({
  description:
    "Add vibest's hooks at the end of Mistral Vibe's hooks.toml. They report a vibest session's work to vibestd, check its tool calls, and do nothing outside vibest sessions",
  file: ({ userHome }) => `${vibeHome || `${userHome}/.vibe`}/hooks.toml`,
  edit: (current = "", { pluginDir }) => {
    const missing = blocksOf(pluginDir).filter((block) => !current.includes(block))

    if (missing.length === 0) return undefined
    const fix = "then run vibest harness setup vibe"

    if (/^\s*hooks\s*=/m.test(current)) return { reason: `it assigns hooks = [...]; use [[hooks]] tables, ${fix}` }

    if (missing.some((block) => current.includes(block.split("\n")[1]!)))
      return { reason: `it holds a changed vibest hook; remove the vibest_ entries, ${fix}` }

    const kept = current === "" ? "" : `${current}${current.endsWith("\n") ? "" : "\n"}\n`

    return { after: `${kept}${missing.join("\n")}` }
  },
})

const ownTurn = (event: Schema.JsonObject) => event.parent_session_id === null

const FAILED = "Vibe's turn failed: "

export const vibeExecutionEnd = (event: Schema.JsonObject) => {
  if (!ownTurn(event)) return Effect.succeed(undefined)
  const conversation = text(event.session_id)
  const at = { ...(conversation !== undefined && { harnessSessionId: conversation }) }

  if (event.hook_event_name === "post_agent") return Effect.succeed({ reply: text(event.response_text) ?? "", ...at })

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

const RUNNING = /to interrupt\)/

export const vibe = (vibeHome: string | undefined): Harness.HarnessDefinition => ({
  id: "vibe",
  binary: "vibe",
  delivery: "typed",
  promptStartsTurn: true,
  ownHarnessSessionId: true,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc"], stopped: (screen) => !RUNNING.test(screen) },
  clearKeys: ["ctrl+c"],
  promptArgs: ["--"],
  setup: vibeSetup(vibeHome),
  version: { min: "3.2.10" },
  checkProvider: noProvider("vibe"),
  // --trust is for this start only and writes nothing; without it an unknown folder stops at a question.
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
  asksForPlan: (event) => event.tool_name === "ui.ask_user_question",
  guardCall: vibeGuardCall,
  guardAnswer: (reason) => (reason ? { decision: "deny", reason } : {}),
})
