import type { Harness } from "@vibest/plugin/builtin"
import { Effect, type FileSystem, Predicate, type Schema, Stream } from "effect"

import { copilotReader } from "./copilot-transcript.ts"
import { NEVER_RESETS, paid } from "./limit.ts"
import { noProvider, opt } from "./models.ts"
import { patchFiles } from "./patch.ts"
import { parseJson, record, text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"
import { copilotRequest } from "./typed-request.ts"

const TAIL = 1024 * 1024

const isStop = (event: Schema.JsonObject, stopped: number) => {
  const data = record(event.data)

  return data?.hookType === "agentStop" && record(data.input)?.timestamp === stopped
}

export const copilotReply = (events: string, stopped?: Schema.Json): string => {
  let reply = ""

  for (const line of events.split("\n")) {
    const event = record(parseJson(line))

    if (event === undefined || event.agentId !== undefined) continue

    if (event.type === "hook.start" && Predicate.isNumber(stopped) && isStop(event, stopped)) break

    if (event.type === "user.message" && !record(event.data)?.isAutopilotContinuation) reply = ""

    if (event.type === "assistant.message") reply = text(record(event.data)?.content) ?? reply
  }

  return reply
}

const tailOf = (fs: FileSystem.FileSystem, file: string) =>
  Effect.gen(function* () {
    const size = Number((yield* fs.stat(file)).size)

    return yield* fs.stream(file, { offset: Math.max(0, size - TAIL) }).pipe(Stream.decodeText, Stream.mkString)
  }).pipe(Effect.orElseSucceed(() => ""))

const resetIn = (lastError: Schema.Json | undefined) => {
  const message = text(record(record(lastError)?.error)?.message)
  const time = Date.parse(text(record(parseJson(message))?.resets_at) ?? "")

  return Number.isNaN(time) ? undefined : time
}

const limitOf = (failure: string, errorType: Schema.Json | undefined, resetAt: number | undefined) => {
  if (errorType !== "rate_limit" && errorType !== "quota") return undefined

  if (paid(failure)) return NEVER_RESETS

  return resetAt === undefined ? {} : { resetAt }
}

const copilotExecutionEnd = (fs: FileSystem.FileSystem) => (event: Schema.JsonObject) => {
  const conversation = text(event.sessionId)
  const at = { ...(conversation !== undefined && { harnessSessionId: conversation }) }
  const line = record(event.line)

  if (line?.type === "abort") return Effect.succeed({ reply: "", interrupted: true, ...at })

  if (line?.type === "session.error") {
    const data = record(line.data)
    const failure = text(data?.message) ?? "unknown"
    const limit = limitOf(failure, data?.errorType, resetIn(event.lastError))

    return Effect.succeed({ reply: "", failure, ...(limit !== undefined && { limit }), ...at })
  }

  const transcript = event.transcriptPath

  if (event.stopReason !== "end_turn" || !Predicate.isString(transcript)) return Effect.succeed(undefined)

  return Effect.map(tailOf(fs, transcript), (events) => ({ reply: copilotReply(events, event.timestamp), ...at }))
}

const copilotToolCall = claudeToolCall({
  shell: new Set(["bash"]),
  command: "command",
  cwd: "cwd",
  files: new Map([
    ["view", "Read"],
    ["edit", "Edit"],
    ["create", "Write"],
    ["apply_patch", "Edit"],
    ["grep", "Grep"],
    ["glob", "Find"],
  ]),
  paths: ["path"],
})

export const copilotGuardCall = (event: Schema.JsonObject) => {
  const { cwd, toolName, toolArgs } = event

  if (toolName !== "apply_patch")
    return (
      copilotToolCall(cwd, toolName, toolArgs) ?? {
        ...(cwd !== undefined && { cwd }),
        tool_name: toolName ?? "",
        tool_input: toolArgs ?? {},
      }
    )

  const patch = text(toolArgs) ?? text(record(toolArgs)?.input) ?? ""
  const files = patchFiles(patch).map((path) => ({ path }))

  return (files.length > 0 ? files : [{}]).flatMap((input) => copilotToolCall(cwd, toolName, input) ?? [])
}

const copilotStartup: NonNullable<Harness.HarnessDefinition["startup"]> = Effect.succeed((pane) =>
  Effect.gen(function* () {
    const screen = yield* pane.screen

    if (screen.includes("Do you trust the files in this folder?") && /❯ 1\. Yes/.test(screen))
      yield* pane.sendKeys(["enter"])
  }),
)

export const copilot = (fs: FileSystem.FileSystem): Harness.HarnessDefinition => ({
  id: "copilot",
  binary: "copilot",
  delivery: "typed",
  startup: copilotStartup,
  ownHarnessSessionId: true,
  systemPromptInPrompt: true,
  interrupt: { keys: ["esc", "esc"], questionKeys: () => ["esc", "esc", "esc"] },
  clearKeys: ["ctrl+u"],
  unreported: ["/compact"],
  promptArgs: ["-i"],
  checkProvider: noProvider("copilot"),
  launchArgs: (i) => [
    ...(i.harnessSessionId === null
      ? []
      : [i.resume ? `--resume=${i.harnessSessionId}` : `--session-id=${i.harnessSessionId}`]),
    "--allow-all",
    "--plugin-dir",
    i.pluginDir,
    ...opt("--model", i.model),
  ],
  models: { args: () => ["--version"], answer: () => [{ model: "auto", default: false }] },
  harnessSessionIdOf: (event) => text(event.sessionId),
  prompt: (event) => (Predicate.isString(event.prompt) && event.prompt.trim() ? { text: event.prompt } : undefined),
  executionEnd: copilotExecutionEnd(fs),
  request: (event) => Effect.succeed(copilotRequest(event)),
  guardCall: copilotGuardCall,
  asksForPlan: (event) => event.toolName === "exit_plan_mode",
  guardAnswer: (reason) => (reason ? { permissionDecision: "deny", permissionDecisionReason: reason } : {}),
  transcript: copilotReader(fs),
})
