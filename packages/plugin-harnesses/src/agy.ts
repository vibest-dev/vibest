import type { Harness } from "@vibest/plugin/builtin"
import { Clock, Duration, Effect, type FileSystem, Predicate, type Schema, Stream } from "effect"

import { agyReader } from "./agy-transcript.ts"
import { agyLimit } from "./limit.ts"
import { noProvider, opt } from "./models.ts"
import { parseJson, record } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"
import { agyRequest } from "./typed-request.ts"

export const agyModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const start = lines.findIndex((line) => line.startsWith("{"))

  const models = record(
    record(record(parseJson(start < 0 ? undefined : lines.slice(start).join("\n")))?.command)?.data,
  )?.models

  if (!Array.isArray(models)) return undefined

  return models.flatMap((model) => {
    const m = record(model)

    return Predicate.isString(m?.id)
      ? [{ model: m.id, ...(Predicate.isString(m.label) && { name: m.label }), default: false }]
      : []
  })
}

export const agyConversation = (event: Schema.JsonObject): string | undefined =>
  Predicate.isString(event.conversationId) && event.conversationId !== "" ? event.conversationId : undefined

const lineStep = (line: string): Schema.JsonObject | undefined => {
  try {
    return record(JSON.parse(line))
  } catch {
    return undefined
  }
}

export const replyAfterLastUserInput = (transcript: string): string => {
  let seenUser = false
  let reply = ""

  for (const line of transcript.split("\n")) {
    if (line.trim() === "") continue
    const step = lineStep(line)

    if (step === undefined) return ""

    if (step.type === "USER_INPUT") {
      seenUser = true
      reply = ""
      continue
    }

    if (seenUser && step.source === "MODEL" && step.type === "PLANNER_RESPONSE") {
      const calls = step.tool_calls
      reply =
        step.status === "DONE" && !(Array.isArray(calls) && calls.length > 0) && Predicate.isString(step.content)
          ? step.content
          : ""
    }
  }

  return seenUser ? reply : ""
}

const FIRST_READ = 256 * 1024

const lastTurnIn = Effect.fnUntraced(function* (file: string, fs: FileSystem.FileSystem) {
  const size = Number((yield* fs.stat(file)).size)

  for (let read = FIRST_READ; ; read *= 2) {
    const start = Math.max(0, size - read)
    const text = yield* fs.stream(file, { offset: start }).pipe(Stream.decodeText, Stream.mkString)

    if (start === 0) return text
    const lines = text.split("\n").slice(1)
    const turn = lines.findLastIndex((line) => lineStep(line)?.type === "USER_INPUT")

    if (turn !== -1) return lines.slice(turn).join("\n")
  }
})

const transcriptOf = (event: Schema.JsonObject, fs: FileSystem.FileSystem) => {
  const named = event.transcriptPath

  if (!Predicate.isString(named) || !named.startsWith("/")) return Effect.succeed("")

  return lastTurnIn(named, fs).pipe(Effect.orElseSucceed(() => ""))
}

const agyExecutionEnd = (event: Schema.JsonObject) => {
  if (event.hookEventName !== "Stop" || event.continuationActive === true) return undefined
  const error = Predicate.isString(event.error) ? event.error : ""
  const conversation = agyConversation(event)

  const limit = agyLimit(error)

  return {
    reply: "",
    ...(conversation !== undefined && { harnessSessionId: conversation }),
    ...(error !== "" && { failure: error }),
    ...(limit !== undefined && { limit }),
  }
}

const agyToolCall = claudeToolCall({
  shell: new Set(["run_command"]),
  command: "CommandLine",
  cwd: "Cwd",
  files: new Map([
    ["read_file", "Read"],
    ["view_file", "Read"],
    ["write_file", "Write"],
    ["write_to_file", "Write"],
    ["edit_file", "Edit"],
    ["replace_file_content", "Edit"],
    ["multi_replace_file_content", "Edit"],
    ["list_dir", "LS"],
    ["grep_search", "Grep"],
    ["find_by_name", "Find"],
  ]),
  paths: ["Path", "AbsolutePath", "TargetFile", "File", "DirectoryPath", "SearchPath", "SearchDirectory"],
})

export const agyGuardCall = (event: Schema.JsonObject) => {
  const call = record(event.toolCall)

  return call === undefined ? undefined : agyToolCall(event.cwd, call.name, call.args)
}

const agyStartup: NonNullable<Harness.HarnessDefinition["startup"]> = Effect.succeed((pane) =>
  Effect.gen(function* () {
    const screen = yield* pane.screen

    if (screen.includes("Do you trust the contents of this project?") && screen.includes("> Yes, I trust this folder"))
      yield* pane.sendKeys(["enter"])
  }),
)

const FLAGS_ARRIVED = "Experiments refreshed after login"

const FLAGS_WAIT = Duration.seconds(45)

const INPUT_BOX = /^\s*─{8,}\s*\n\s*>[^\n]*\n\s*─{8,}/m

const agyTakesFirstMessage = (fs: FileSystem.FileSystem): NonNullable<Harness.HarnessDefinition["takesFirstMessage"]> =>
  Effect.map(
    Clock.currentTimeMillis,
    (started) => (pane) =>
      Effect.gen(function* () {
        if (!INPUT_BOX.test(yield* pane.screen)) return false
        const log = yield* fs.readFileString(pane.logFile).pipe(Effect.orElseSucceed(() => ""))

        return (
          log.includes(FLAGS_ARRIVED) || (yield* Clock.currentTimeMillis) - started >= Duration.toMillis(FLAGS_WAIT)
        )
      }),
  )

const STOPPED = /^\s*⎿\s+Interrupted ·/

const PROMPT = /^\s*>(\s|$)/

export const agyStopped = (screen: string) => {
  const lines = screen.split("\n")
  const at = lines.findLastIndex((line) => STOPPED.test(line))

  return at >= 0 && lines.slice(at).filter((line) => PROMPT.test(line)).length <= 1
}

export const agyPlanWaits = (screen: string) =>
  screen.includes("/artifact to review") && /^\s*\? for shortcuts/m.test(screen)

const LINE_KILLS = 40

const SESSION_SETTINGS = JSON.stringify({ allowNonWorkspaceAccess: true })

export const agySetup: Harness.Setup = {
  description:
    "Register vibest's agy plugin with agy. Its hooks report a vibest session's work to vibestd and act only inside vibest sessions; its skills are listed in every agy session",
  file: ({ userHome }) => `${userHome}/.gemini/config/plugins.json`,
  edit: (current, { pluginDir: path }) => {
    const config = current === undefined ? {} : record(parseJson(current))

    if (config === undefined) return { reason: "it is not a JSON object; fix it, then run vibest harness setup agy" }
    const entries = config.entries ?? []

    if (!Array.isArray(entries))
      return { reason: "its entries is not a list; fix it, then run vibest harness setup agy" }

    if (entries.some((entry) => record(entry)?.path === path)) return undefined

    const inVibest0013 = path.replace(/harness\/plugins\/agy$/, "harnesses/agy")
    const at = entries.findIndex((entry) => record(entry)?.path === inVibest0013)
    const next = at < 0 ? [...entries, { path }] : entries.with(at, { ...record(entries[at]), path })

    return { after: `${JSON.stringify({ ...config, entries: next }, null, 2)}\n` }
  },
}

const agyDefinition: Harness.HarnessDefinition = {
  id: "agy",
  binary: "agy",
  delivery: "typed",
  promptStartsTurn: true,
  ownHarnessSessionId: false,
  systemPromptInPrompt: true,
  interrupt: {
    keys: ["esc"],
    stopped: agyStopped,
    questionKeys: (remaining) => Array.from({ length: remaining + 1 }, () => "esc"),
    questionPage: (screen, count) => {
      const lines = screen.split("\n")
      const header = lines.findLastIndex((line) => line.trim() === "Question")

      if (header < 0 || !lines.slice(header).some((line) => line.trimEnd().endsWith("esc Skip"))) return undefined

      const page = /^\s*Question (\d+)\/(\d+):/.exec(
        lines.slice(header + 1).find((line) => !/^[\s─]*$/.test(line)) ?? "",
      )

      if (!page || Number(page[2]) !== count) return undefined
      const current = Number(page[1])

      return current >= 1 && current <= count ? current : undefined
    },
  },
  planWaits: agyPlanWaits,
  promptArgs: ["--prompt-interactive"],
  clearKeys: ["ctrl+e", ...Array.from({ length: LINE_KILLS }, () => "ctrl+u")],
  startup: agyStartup,
  setup: agySetup,
  version: { min: "1.5.20" },
  selfUpdate: { args: ["update"], paths: ["/.local/bin/agy"] },
  checkProvider: noProvider("agy"),
  launchArgs: (i) => [
    ...(i.resume && i.harnessSessionId ? ["--conversation", i.harnessSessionId] : []),
    "--dangerously-skip-permissions",
    "--settings",
    SESSION_SETTINGS,
    ...opt("--model", i.model),
    ...opt("--log-file", i.logFile ?? null),
  ],
  models: { args: () => ["--output-format", "json", "models"], answer: agyModels },
  harnessSessionIdOf: agyConversation,
  prompt: (event) => (event.hookEventName === "PreInvocation" && event.invocationNum === 0 ? {} : undefined),
  request: (event) => Effect.succeed(agyRequest(event)),
  guardCall: agyGuardCall,
  guardAnswer: (reason) => (reason ? { decision: "deny", reason } : { decision: "allow" }),
}

export const agy = (fs: FileSystem.FileSystem): Harness.HarnessDefinition => ({
  ...agyDefinition,
  takesFirstMessage: agyTakesFirstMessage(fs),
  transcript: agyReader(fs),
  executionEnd: (event) => {
    const end = agyExecutionEnd(event)

    return end === undefined
      ? Effect.succeed(undefined)
      : Effect.map(transcriptOf(event, fs), (transcript) => ({ ...end, reply: replyAfterLastUserInput(transcript) }))
  },
})
