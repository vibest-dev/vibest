import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { countsOf, type Hunk, replacing } from "./patch.ts"
import { edgesOf, openLines, sizeOf } from "./transcript-file.ts"
import { type Step as Done, transcriptBuilder } from "./transcript.ts"

const Step = Schema.Struct({
  step_index: Schema.optional(Schema.Int),
  type: Schema.String,
  status: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  thinking: Schema.optional(Schema.String),
  created_at: Schema.optional(Schema.String),
  exit_code: Schema.optional(Schema.Int),
  media: Schema.optional(Schema.Array(Schema.Struct({ mime_type: Schema.String, uri: Schema.String }))),
  tool_calls: Schema.optional(
    Schema.Array(
      Schema.Struct({ name: Schema.String, args: Schema.optional(Schema.Record(Schema.String, Schema.Json)) }),
    ),
  ),
})

const decodeStep = Schema.decodeUnknownOption(Schema.fromJsonString(Step))

const RESULTS = new Set(["GENERIC", "SYSTEM_MESSAGE"])

const BLOCK = /^(?=[QA]\d+: )/m

const ANSWER = /^A(\d+): ([\s\S]*)$/

const UNANSWERED = "User Skipped"

const answersIn = (text: string) =>
  text.split(BLOCK).flatMap((block) => {
    const [, number, answer = ""] = ANSWER.exec(block) ?? []

    return number === undefined ? [] : [{ number: Number(number), answer: answer.trim() }]
  })

const decodeAsked = Schema.decodeUnknownOption(
  Schema.Struct({ questions: Schema.Array(Schema.Struct({ question: Schema.String })) }),
)

const answersTo = (input: Schema.Json, found: ReturnType<typeof answersIn> = []) => {
  const { questions } = Option.getOrElse(decodeAsked(input), () => ({ questions: [] }))

  const isWhole =
    questions.length > 0 &&
    found.length === questions.length &&
    found.every(
      ({ number, answer }, n) => number === n + 1 && !questions.some((asked) => answer.includes(asked.question)),
    )

  return isWhole ? { answers: found.map(({ answer }) => (answer === UNANSWERED ? null : answer)) } : undefined
}

export const agyLine = ({ ref, text }: T.Line, isWhole: boolean) => {
  const step = Option.getOrUndefined(decodeStep(text))

  if (step === undefined || !RESULTS.has(step.type)) return { ref, step }
  const { content = "" } = step

  return { ref, step: { ...step, content: isWhole ? content : edgesOf(content) }, recorded: answersIn(content) }
}

const KINDS = {
  run_command: "command",
  write_file: "edit",
  write_to_file: "edit",
  edit_file: "edit",
  replace_file_content: "edit",
  multi_replace_file_content: "edit",
  read_file: "read",
  view_file: "read",
  list_dir: "search",
  grep_search: "search",
  find_by_name: "search",
  search_web: "web",
  read_url_content: "web",
} as const

const TITLE_KEYS = [
  "toolSummary",
  "CommandLine",
  "TargetFile",
  "Path",
  "AbsolutePath",
  "File",
  "Query",
  "SearchPath",
  "DirectoryPath",
  "Url",
  "Prompt",
  "Message",
]

const EDIT_LISTS = ["ReplacementChunks", "Edits"]

const replaced = (input: Schema.Json) =>
  replacing(
    T.field(input, ["TargetContent", "Target"]) ?? "",
    T.field(input, ["ReplacementContent", "Replacement"]) ?? "",
  )

const chunksIn = (input: Schema.Json) =>
  Predicate.isObject(input)
    ? Object.entries(input).flatMap(([name, value]) => (EDIT_LISTS.includes(name) && Array.isArray(value) ? value : []))
    : []

const hunksIn = ({ toolName, input }: Done): ReadonlyArray<Hunk> | undefined => {
  switch (toolName) {
    case "write_file":
    case "write_to_file":
      return [replacing("", T.field(input, ["Content", "CodeContent"]) ?? "")]
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content": {
      const chunks = chunksIn(input)

      return (chunks.length === 0 ? [input] : chunks).map(replaced)
    }
  }

  return undefined
}

const WRITES = new Set(["write_file", "write_to_file"])

const isNew = (input: Schema.Json) => Predicate.isObject(input) && "Overwrite" in input && input.Overwrite === false

const agyEdits = (step: Done): ReadonlyArray<T.FileCounts> => {
  const path = T.pathIn(step.input)

  if (path !== undefined && WRITES.has(step.toolName) && !isNew(step.input)) return [{ path }]
  const hunks = hunksIn(step)

  return path === undefined || hunks === undefined ? [] : [{ path, ...countsOf(hunks) }]
}

const REQUEST = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))

const decoded = (args: Schema.JsonObject): Schema.JsonObject =>
  Object.fromEntries(
    Object.entries(args).map(([name, value]) => [name, Option.getOrElse(decodeJson(value), () => value)]),
  )

const inputOf = (args: Schema.JsonObject, isFull: boolean): Schema.Json => {
  const input = isFull ? args : decoded(args)

  const command = T.field(input, ["CommandLine"])

  return command === undefined ? input : { command, ...input }
}

const HEADER = /^(?:Created At: .*\n)?(?:Completed At: .*\n)?/

const FINISHED =
  /timestamp=(\S+)[\s\S]*Task id "[^"]*\/task-(\d+)" finished with result:\n(?:Duration: .*\n)?(?:Command exited with code (\d+)\.)?/

const endOfSecond = (at = "") => Date.parse(at) + 999

export const agyTranscript = (lines: ReadonlyArray<ReturnType<typeof agyLine>>, isFull = false) => {
  const transcript = transcriptBuilder({ harness: "agy", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: agyEdits })
  const pending: Array<{ readonly toolCallId: string; readonly input: Schema.Json }> = []
  const background = new Map<number, string>()
  let latest: number | undefined

  const timeOf = ({ created_at }: typeof Step.Type) => {
    const time = endOfSecond(created_at)

    if (!Number.isNaN(time)) latest = Math.max(latest ?? time, time)

    return latest
  }

  for (const line of lines) {
    const { step } = line

    if (step === undefined) {
      transcript.add(line.ref, undefined, T.notice("unsupported", "an agy transcript line Vibest cannot read"))
      continue
    }

    const at = timeOf(step)

    switch (step.type) {
      case "USER_INPUT": {
        pending.length = 0
        const text = REQUEST.exec(step.content ?? "")?.[1] ?? step.content ?? ""

        if (text !== "/compact") transcript.user(line.ref, at, [{ type: "text", text }])
        break
      }

      case "PLANNER_RESPONSE":
        if (step.thinking) transcript.add(line.ref, at, T.reasoning(`${line.ref}.thinking`))

        if (step.content) transcript.add(line.ref, at, { type: "text", text: step.content })
        ;(step.tool_calls ?? []).forEach((call, n) => {
          const toolCallId = `${line.ref}.${n}`
          const input = inputOf(call.args ?? {}, isFull)
          pending.push({ toolCallId, input })
          transcript.call(line.ref, at, { ref: toolCallId, toolCallId, toolName: call.name, input })
        })
        break
      case "GENERIC": {
        const called = pending.shift()
        const text = (step.content ?? "").replace(HEADER, "")

        if (called === undefined) break
        const { toolCallId, input } = called

        if (step.status === "RUNNING") background.set(step.step_index ?? -1, toolCallId)
        else
          transcript.resolve(toolCallId, {
            at,
            failed: step.status === "ERROR" || step.status === "CANCELED",
            output: () => text,
            detail: answersTo(input, line.recorded) ?? text,
            exitCode: step.exit_code,
            files: (step.media ?? []).map(({ mime_type, uri }) => ({ mediaType: mime_type, url: uri })),
          })

        break
      }

      case "SYSTEM_MESSAGE": {
        const { content = "" } = step
        const [, ended, task, exit] = FINISHED.exec(content) ?? []
        const toolCallId = background.get(Number(task))

        if (toolCallId === undefined) break
        background.delete(Number(task))
        transcript.resolve(toolCallId, { at: endOfSecond(ended), output: () => content, exitCode: Number(exit ?? 0) })
        break
      }

      case "CHECKPOINT":
        transcript.add(line.ref, at, T.notice("compacted", "The conversation was compacted"))
        break

      case "ERROR_MESSAGE":
        break
      default:
        transcript.add(line.ref, at, T.notice("unsupported", `an agy ${step.type} step`))
    }
  }

  return { messages: transcript.messages, background: [...background.values()] }
}

const FULL = "transcript_full.jsonl"

export const withPictures = (fs: FileSystem.FileSystem) => (message: T.Read) =>
  Effect.forEach(message.parts, (part) =>
    part.type === "file" && !part.url.startsWith("data:")
      ? fs.stat(part.url).pipe(
          Effect.map(({ size }) => [T.file(part.providerMetadata.vibest.ref, { ...part, size: Number(size) })]),
          Effect.orElseSucceed((): Array<T.Part> => []),
        )
      : Effect.succeed([part]),
  ).pipe(Effect.map((parts) => ({ ...message, parts: parts.flat() })))

export const agyReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  file: (source) => {
    const logs = `${source.userHome}/.gemini/antigravity-cli/brain/${source.harnessSessionId}/.system_generated/logs`

    return fs.exists(`${logs}/${FULL}`).pipe(
      Effect.orElseSucceed(() => false),
      Effect.map((isFull) => `${logs}/${isFull ? FULL : "transcript.jsonl"}`),
    )
  },
  version: sizeOf(fs),
  open: (file, ...at) =>
    openLines(fs, agyLine, (lines) => {
      const { messages, background } = agyTranscript(lines, file.endsWith(FULL))

      return Effect.map(Effect.forEach(messages, withPictures(fs)), (shown) => ({ messages: shown, background }))
    })(file, ...at),
  attachment: (_file, url) => fs.readFile(url).pipe(Effect.orElseSucceed(() => undefined)),
})
