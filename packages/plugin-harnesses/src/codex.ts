import type { Harness } from "@vibest/plugin/builtin"
import { Clock, Effect, type FileSystem, Option, Predicate, Schedule, Schema, Stream } from "effect"

import { codexLimit } from "./limit.ts"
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
  Stop: "end",
  Interrupt: "end",
  PostModelRequest: "model",
} as const

const hookArgs = (pluginDir: string) =>
  Object.entries(HOOKS).flatMap(([event, action]) => {
    const command = JSON.stringify(`sh '${pluginDir}/hooks/vibest.sh' ${action}`)
    const guard = event === "PreToolUse"

    return [
      "-c",
      `hooks.${event}=[{${guard ? 'matcher="*",' : ""}hooks=[{type="command",command=${command},timeout=30${guard ? ',onFailure="block"' : ""}}]}]`,
    ]
  })

const ownTurn = (event: Schema.JsonObject) => event.agent_id === undefined || event.agent_id === null

const TurnEnd = Schema.Struct({
  type: Schema.Literal("event_msg"),
  payload: Schema.Struct({
    type: Schema.Literals(["task_complete", "turn_aborted"]),
    turn_id: Schema.String,
    last_agent_message: Schema.optional(Schema.NullOr(Schema.String)),
    error: Schema.optional(Schema.NullOr(Schema.Struct({ message: Schema.String }))),
  }),
})

const decodeTurnEnd = Schema.decodeUnknownOption(Schema.fromJsonString(TurnEnd))

const TAIL = 1024 * 1024

const turnEndIn = (fs: FileSystem.FileSystem, file: string, turn: string) =>
  Effect.gen(function* () {
    const size = Number((yield* fs.stat(file)).size)
    const offset = Math.max(0, size - TAIL)
    const tail = yield* fs.stream(file, { offset }).pipe(Stream.decodeText, Stream.mkString)

    return tail
      .split("\n")
      .flatMap((line) => Option.toArray(decodeTurnEnd(line)))
      .find(({ payload }) => payload.turn_id === turn)?.payload
  }).pipe(Effect.orElseSucceed(() => undefined))

const writtenTurnEnd = (fs: FileSystem.FileSystem, event: Schema.JsonObject) => {
  const file = text(event.transcript_path)
  const turn = text(event.turn_id)

  if (file === undefined || turn === undefined) return Effect.succeed(undefined)

  return turnEndIn(fs, file, turn).pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: (end) => end !== undefined }),
    Effect.timeout("5 seconds"),
    Effect.orElseSucceed(() => undefined),
  )
}

export const codexExecutionEnd = (fs: FileSystem.FileSystem) => (event: Schema.JsonObject) =>
  Effect.gen(function* () {
    const name = event.hook_event_name
    const isFailedAttempt = name === "PostModelRequest" && event.status === "failed"

    if (!ownTurn(event) || (name !== "Stop" && name !== "Interrupt" && !isFailedAttempt)) return undefined
    const end = yield* writtenTurnEnd(fs, event)
    const conversation = text(event.session_id)
    const at = { ...(conversation !== undefined && { harnessSessionId: conversation }) }

    if (name === "Interrupt" || end?.type === "turn_aborted") return { reply: "", interrupted: true, ...at }
    const failure = end?.error?.message

    if (failure !== undefined) {
      const limit = codexLimit(failure, yield* Clock.currentTimeMillis)

      return { reply: "", failure, ...(limit !== undefined && { limit }), ...at }
    }

    if (isFailedAttempt) return undefined

    return { reply: end?.last_agent_message ?? text(event.last_assistant_message) ?? "", ...at }
  })

export const PATCH_FILE = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm

const codexToolCall = claudeToolCall({
  shell: new Set(["Bash"]),
  command: "command",
  cwd: "workdir",
  files: new Map([
    ["apply_patch", "Edit"],
    ["view_image", "Read"],
  ]),
  paths: ["path"],
})

export const codexGuardCall = (event: Schema.JsonObject) => {
  if (event.tool_name !== "apply_patch") return codexToolCall(event.cwd, event.tool_name, event.tool_input) ?? event
  const patch = text(record(event.tool_input)?.command) ?? ""
  const paths = [...patch.matchAll(PATCH_FILE)].map(([, path]) => ({ path: path! }))

  return (paths.length > 0 ? paths : [{}]).flatMap((input) => codexToolCall(event.cwd, event.tool_name, input) ?? [])
}

export const codex = (fs: FileSystem.FileSystem): Harness.HarnessDefinition => ({
  id: "codex",
  binary: "codex",
  delivery: "typed",
  ownHarnessSessionId: false,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc"] },
  unreported: ["/compact"],
  promptArgs: ["--"],
  version: { min: "0.173.0" },
  selfUpdate: { args: ["update"], paths: ["/.codex/packages/standalone/"] },
  checkProvider: noProvider("codex"),
  launchArgs: (i) => [
    ...(i.resume && i.harnessSessionId ? ["resume", i.harnessSessionId] : []),
    "--no-daemon",
    "--dangerously-bypass-approvals-and-sandbox",
    "--dangerously-bypass-hook-trust",
    "-c",
    "check_for_update_on_startup=false",
    "-c",
    `projects={${JSON.stringify(i.directory)}={trust_level="trusted"}}`,
    ...hookArgs(i.pluginDir),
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
  executionEnd: codexExecutionEnd(fs),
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
})
