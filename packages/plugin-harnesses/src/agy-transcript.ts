import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { type FileChange, type Hunk, replacing } from "./patch.ts"
import { readFile } from "./transcript-file.ts"
import { type Step as Done, transcriptBuilder } from "./transcript.ts"

const Step = Schema.Struct({
  type: Schema.String,
  status: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  thinking: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  created_at: Schema.optional(Schema.String),
  exit_code: Schema.optional(Schema.Int),
  tool_calls: Schema.optional(
    Schema.Array(
      Schema.Struct({ name: Schema.String, args: Schema.optional(Schema.Record(Schema.String, Schema.Json)) }),
    ),
  ),
})

const decodeStep = Schema.decodeUnknownOption(Schema.fromJsonString(Step))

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

const PATH_KEYS = ["TargetFile", "Path", "AbsolutePath", "File"]

const replaced = (input: Schema.Json) =>
  replacing(
    T.field(input, ["TargetContent", "Target"]) ?? "",
    T.field(input, ["ReplacementContent", "Replacement"]) ?? "",
  )

const chunksIn = (input: Schema.Json) =>
  Predicate.isObject(input) && "ReplacementChunks" in input && Array.isArray(input.ReplacementChunks)
    ? input.ReplacementChunks
    : []

const hunksIn = ({ toolName, input }: Done): ReadonlyArray<Hunk> | undefined => {
  switch (toolName) {
    case "write_file":
    case "write_to_file":
      return [replacing("", T.field(input, ["Content", "CodeContent"]) ?? "")]
    case "edit_file":
    case "replace_file_content":
      return [replaced(input)]
    case "multi_replace_file_content":
      return chunksIn(input).map(replaced)
  }

  return undefined
}

const agyEdits = (step: Done): ReadonlyArray<FileChange> => {
  const path = T.field(step.input, PATH_KEYS)
  const hunks = hunksIn(step)

  return path === undefined || hunks === undefined ? [] : [{ path, hunks }]
}

const REQUEST = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/

const inputOf = (args: Schema.JsonObject): Schema.Json => {
  const command = T.field(args, ["CommandLine"])

  return command === undefined ? args : { command, ...args }
}

const SKIPPED = new Set(["SYSTEM_MESSAGE"])

export const agyTranscript: T.Decode = (lines) => {
  const transcript = transcriptBuilder({ harness: "agy", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: agyEdits })
  const pending: Array<string> = []

  for (const line of lines) {
    if (line.text.trim() === "") continue
    const step = Option.getOrUndefined(decodeStep(line.text))
    const at = step?.created_at

    if (step === undefined) {
      transcript.add(line.ref, undefined, T.notice("unsupported", "an agy transcript line Vibest cannot read"))
      continue
    }

    switch (step.type) {
      case "USER_INPUT":
        pending.length = 0
        transcript.user(line.ref, at, [
          { type: "text", text: REQUEST.exec(step.content ?? "")?.[1] ?? step.content ?? "" },
        ])
        break
      case "PLANNER_RESPONSE":
        if (step.thinking) transcript.add(line.ref, at, T.reasoning(`${line.ref}.thinking`, step.thinking))

        if (step.content) transcript.add(line.ref, at, { type: "text", text: step.content })
        ;(step.tool_calls ?? []).forEach((call, n) => {
          const toolCallId = `${line.ref}.${n}`
          pending.push(toolCallId)
          transcript.call(line.ref, at, {
            ref: toolCallId,
            toolCallId,
            toolName: call.name,
            input: inputOf(call.args ?? {}),
          })
        })
        break
      case "GENERIC": {
        const toolCallId = pending.shift()

        if (toolCallId !== undefined && step.status !== "RUNNING")
          transcript.resolve(
            toolCallId,
            step.status === "ERROR" ? { error: step.error ?? step.content ?? "" } : { output: step.content ?? "" },
            { at, exitCode: step.exit_code },
          )

        break
      }

      case "ERROR_MESSAGE":
        transcript.add(line.ref, at, { type: "text", text: step.error ?? step.content ?? "" })
        break
      default:
        if (!SKIPPED.has(step.type)) transcript.add(line.ref, at, T.notice("unsupported", `an agy ${step.type} step`))
    }
  }

  return transcript.messages
}

export const agyTranscriptPath = (source: { readonly userHome: string; readonly harnessSessionId: string }) =>
  `${source.userHome}/.gemini/antigravity-cli/brain/${source.harnessSessionId}/.system_generated/logs/transcript.jsonl`

export const agyReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  file: (source) => Effect.succeed(agyTranscriptPath(source)),
  read: readFile(fs, agyTranscript),
})
