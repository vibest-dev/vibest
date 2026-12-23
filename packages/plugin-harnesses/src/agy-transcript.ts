import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

import { lineDiff, transcriptBuilder, type EditOf } from "./transcript.ts"

const Step = Schema.Struct({
  type: Schema.String,
  status: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  thinking: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  created_at: Schema.optional(Schema.String),
  tool_calls: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.String, args: Schema.optional(Schema.Json) }))),
})

const decodeStep = Schema.decodeUnknownOption(Schema.fromJsonString(Step))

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

const lines = (input: Schema.Json, keys: ReadonlyArray<string>) => T.lineCount(T.field(input, keys) ?? "")

const replaced = (input: Schema.Json, target: ReadonlyArray<string>, replacement: ReadonlyArray<string>) =>
  lineDiff(T.field(input, target) ?? "", T.field(input, replacement) ?? "")

const agyEdit: EditOf = (toolName, input) => {
  const path = T.field(input, PATH_KEYS)

  if (path === undefined) return []

  switch (toolName) {
    case "write_file":
    case "write_to_file":
      return [{ path, added: lines(input, ["Content", "CodeContent"]), removed: 0 }]
    case "edit_file":
    case "replace_file_content":
      return [{ path, ...replaced(input, ["Target", "TargetContent"], ["Replacement", "ReplacementContent"]) }]
    case "multi_replace_file_content": {
      const chunks =
        Predicate.isObject(input) && "ReplacementChunks" in input && Array.isArray(input.ReplacementChunks)
          ? input.ReplacementChunks
          : []

      return [
        chunks.reduce<typeof T.Edit.Type>(
          (sum, chunk) => {
            const counts = replaced(chunk, ["TargetContent", "Target"], ["ReplacementContent", "Replacement"])

            return { path, added: sum.added + counts.added, removed: sum.removed + counts.removed }
          },
          { path, added: 0, removed: 0 },
        ),
      ]
    }
  }

  return []
}

const SKIPPED = new Set(["SYSTEM_MESSAGE"])

export const agyTranscript: T.Decode = (lines) => {
  const transcript = transcriptBuilder("agy", agyEdit)
  const pending: Array<string> = []

  for (const line of lines) {
    if (line.text.trim() === "") continue
    const step = Option.getOrUndefined(decodeStep(line.text))
    const at = step?.created_at

    if (step === undefined) {
      transcript.add(line.ref, undefined, T.notice("unsupported", "an agy transcript line vibest cannot read"))
      continue
    }

    switch (step.type) {
      case "USER_INPUT":
        pending.length = 0
        transcript.user(line.ref, at, [{ type: "text", text: step.content ?? "" }])
        break
      case "PLANNER_RESPONSE":
        if (step.thinking) transcript.add(line.ref, at, T.reasoning(`${line.ref}.thinking`, step.thinking))

        if (step.content) transcript.add(line.ref, at, { type: "text", text: step.content })
        ;(step.tool_calls ?? []).forEach((call, n) => {
          const toolCallId = `${line.ref}.${n}`
          const input = call.args ?? {}
          pending.push(toolCallId)
          transcript.add(
            line.ref,
            at,
            T.toolCall({
              ref: toolCallId,
              toolCallId,
              toolName: call.name,
              title: T.titleOf(input, TITLE_KEYS),
              input,
            }),
          )
        })
        break
      case "GENERIC": {
        const toolCallId = pending.shift()

        if (toolCallId !== undefined && step.status !== "RUNNING")
          transcript.resolve(
            toolCallId,
            step.status === "ERROR" ? { error: step.error ?? step.content ?? "" } : { output: step.content ?? "" },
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
