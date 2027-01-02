import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { countsOf, replacing } from "./patch.ts"
import { edgesOf, openLines, sizeOf } from "./transcript-file.ts"
import { activeBranch, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Data = Schema.Struct({
  mimeType: Schema.String,
  data: Schema.String,
  size: Schema.optional(Schema.Int),
  displayName: Schema.optional(Schema.String),
})

type Data = typeof Data.Type

const Part = Schema.Struct({
  text: Schema.optional(Schema.String),
  thought: Schema.optional(Schema.Boolean),
  inlineData: Schema.optional(Data),
  functionCall: Schema.optional(
    Schema.Struct({ id: Schema.String, name: Schema.String, args: Schema.optional(Schema.Json) }),
  ),
  functionResponse: Schema.optional(
    Schema.Struct({
      id: Schema.String,
      response: Schema.optional(
        Schema.Struct({ output: Schema.optional(Schema.Json), error: Schema.optional(Schema.Json) }),
      ),
      parts: Schema.optional(Schema.Array(Schema.Struct({ inlineData: Schema.optional(Data) }))),
    }),
  ),
})

type Part = typeof Part.Type

const Line = Schema.Struct({
  type: Schema.String,
  subtype: Schema.optional(Schema.String),
  uuid: Schema.String,
  parentUuid: Schema.optional(Schema.NullOr(Schema.String)),
  timestamp: Schema.optional(Schema.String),
  message: Schema.optional(Schema.Struct({ parts: Schema.optional(Schema.Array(Part)) })),
  systemPayload: Schema.optional(Schema.Json),
  toolCallResult: Schema.optional(
    Schema.Struct({
      status: Schema.optional(Schema.String),
      errorType: Schema.optional(Schema.String),
      resultDisplay: Schema.optional(Schema.Json),
    }),
  ),
})

type Line = typeof Line.Type

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Line))

const Detail = Schema.Struct({
  type: Schema.optionalKey(Schema.String),
  exitCode: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  diffStat: Schema.optionalKey(Schema.Struct({ model_added_lines: Schema.Int, model_removed_lines: Schema.Int })),
})

const decodeDetail = Schema.decodeUnknownOption(Detail)

const detailOf = (display: Schema.Json | undefined) => Option.getOrUndefined(decodeDetail(display))

const Authored = Schema.Struct({ displayText: Schema.NonEmptyString })

const decodeAuthored = Schema.decodeUnknownOption(Authored)

const textIn = (value: Schema.Json | undefined) => (Predicate.isString(value) ? value : "")

const lightData = (inline: Data): Data => ({ ...inline, data: "", size: T.bytesIn(inline.data) })

const lightened = (part: Part): Part => {
  const response = part.functionResponse

  return {
    ...part,
    ...(part.thought === true && { text: "…" }),
    ...(part.inlineData && { inlineData: lightData(part.inlineData) }),
    ...(response && {
      functionResponse: {
        ...response,
        response: {
          ...(response.response?.output !== undefined && { output: edgesOf(textIn(response.response.output)) }),
          ...(response.response?.error !== undefined && { error: edgesOf(textIn(response.response.error)) }),
        },
        parts: response.parts?.map(({ inlineData }) => ({ inlineData: inlineData && lightData(inlineData) })),
      },
    }),
  }
}

export const qwenLine = ({ ref, text }: T.Line, isWhole: boolean) => {
  const line = Option.getOrUndefined(decodeLine(text))

  if (isWhole || line?.message?.parts === undefined) return { ref, line }

  const result = line.toolCallResult

  return {
    ref,
    line: {
      ...line,
      message: { parts: line.message.parts.map(lightened) },
      ...(result && { toolCallResult: { ...result, resultDisplay: detailOf(result.resultDisplay) } }),
    },
  }
}

const KINDS = {
  run_shell_command: "command",
  edit: "edit",
  write_file: "edit",
  notebook_edit: "edit",
  read_file: "read",
  grep_search: "search",
  glob: "search",
  list_directory: "search",
  web_fetch: "web",
  web_search: "web",
  agent: "agent",
} as const

const EDITS = new Set(["edit", "write_file", "notebook_edit"])

const qwenEdits = ({ toolName, input, detail }: Step): ReadonlyArray<T.FileCounts> => {
  const path = T.field(input, ["file_path", "notebook_path"])

  if (!EDITS.has(toolName) || path === undefined) return []
  const stat = detailOf(detail)?.diffStat

  if (stat !== undefined) return [{ path, added: stat.model_added_lines, removed: stat.model_removed_lines }]

  const after = T.field(input, ["content", "new_string", "new_source"]) ?? ""

  return [{ path, ...countsOf([replacing(T.field(input, ["old_string"]) ?? "", after)]) }]
}

const attachedOf = ({ mimeType, data, size, displayName }: Data): T.Attached => ({
  mediaType: mimeType,
  ...(displayName !== undefined && { filename: displayName }),
  url: `data:${mimeType};base64,${data}`,
  size,
})

const PROMPTS = new Set([undefined, "mid_turn_user_message"])

export const qwenTranscript = (lines: ReadonlyArray<ReturnType<typeof qwenLine>>, shown?: string) => {
  const transcript = transcriptBuilder({ harness: "qwen", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: qwenEdits })

  const active = activeBranch(
    lines.flatMap(({ line }) => (line === undefined ? [] : [{ id: line.uuid, parent: line.parentUuid ?? undefined }])),
    lines.find(({ ref }) => ref === shown)?.line?.uuid,
  )

  const user = (
    ref: string,
    at: string | undefined,
    { message, systemPayload }: Pick<Line, "message" | "systemPayload">,
  ) => {
    const recorded = message?.parts ?? []
    const authored = Option.getOrUndefined(decodeAuthored(systemPayload))?.displayText

    const parts =
      authored === undefined ? recorded : [{ text: authored }, ...recorded.filter((part) => part.text === undefined)]

    const shownParts = parts.flatMap((part, n): Array<T.Part> => {
      if (part.inlineData?.mimeType.startsWith("image/")) return [T.file(`${ref}.${n}`, attachedOf(part.inlineData))]

      return part.text ? [{ type: "text", text: part.text }] : []
    })

    if (shownParts.length > 0) transcript.user(ref, at, shownParts)
  }

  const assistant = (ref: string, at: string | undefined, parts: ReadonlyArray<Part>) => {
    parts.forEach((part, n) => {
      const own = `${ref}.${n}`
      const call = part.functionCall

      if (call !== undefined) {
        const input = call.args ?? {}
        transcript.call(ref, at, { ref: own, toolCallId: call.id, toolName: call.name, input })
        const plan = call.name === "exit_plan_mode" ? T.field(input, ["plan"]) : undefined

        if (plan) transcript.add(ref, at, { type: "text", text: plan })

        return
      }

      if (!part.text) return

      transcript.add(ref, at, part.thought === true ? T.reasoning(own) : { type: "text", text: part.text })
    })
  }

  const result = (at: string | undefined, { message, toolCallResult }: Line) => {
    const parts = message?.parts ?? []

    for (const { functionResponse } of parts) {
      if (functionResponse === undefined) continue
      const { id, response, parts: attached = [] } = functionResponse
      const output = textIn(response?.error ?? response?.output)
      const detail = detailOf(toolCallResult?.resultDisplay)

      transcript.resolve(id, {
        at,
        failed: toolCallResult?.status !== "success",
        ...(toolCallResult?.errorType === "execution_denied" && { denied: { reason: output } }),
        output: () => output,
        detail: toolCallResult?.resultDisplay,
        exitCode: detail?.type === "shell_result" ? (detail.exitCode ?? undefined) : undefined,
        files: [...attached, ...parts].flatMap(({ inlineData }) =>
          inlineData?.mimeType.startsWith("image/") ? attachedOf(inlineData) : [],
        ),
      })
    }
  }

  for (const { ref, line } of lines) {
    if (line === undefined) {
      transcript.add(ref, undefined, T.notice("unsupported", "a Qwen Code transcript line Vibest cannot read"))
      continue
    }

    if (!active.has(line.uuid)) continue
    const parts = line.message?.parts ?? []

    if (line.type === "user" && PROMPTS.has(line.subtype)) user(ref, line.timestamp, line)

    if (line.type === "assistant") assistant(ref, line.timestamp, parts)

    if (line.type === "tool_result") result(line.timestamp, line)

    if (line.subtype === "chat_compression")
      transcript.add(ref, line.timestamp, T.notice("compacted", "The conversation was compacted"))
  }

  return transcript.messages
}

const folderOf = ({ userHome, configDir, directory }: Harness.TranscriptSource) =>
  `${configDir ?? `${userHome}/.qwen`}/projects/${directory.replace(/[^a-zA-Z0-9]/g, "-")}/chats`

export const qwenReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  configDirEnv: "QWEN_HOME",
  file: (source) => Effect.succeed(`${folderOf(source)}/${source.harnessSessionId}.jsonl`),
  version: sizeOf(fs),
  open: openLines(fs, qwenLine, (lines, shown) => Effect.sync(() => ({ messages: qwenTranscript(lines, shown) }))),
})
