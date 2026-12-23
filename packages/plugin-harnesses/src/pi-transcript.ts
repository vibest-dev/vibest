import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Config, Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { fileTranscript } from "./transcript-file.ts"
import { activeBranch, commandParts, transcriptBuilder, type EditOf } from "./transcript.ts"

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  thinking: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  arguments: Schema.optional(Schema.Json),
})

const Content = Schema.Union([Schema.String, Schema.Array(Block)])

type Content = typeof Content.Type

const Message = Schema.Struct({
  role: Schema.String,
  content: Schema.optional(Content),
  errorMessage: Schema.optional(Schema.String),
  toolCallId: Schema.optional(Schema.String),
  details: Schema.optional(Schema.Json),
  isError: Schema.optional(Schema.Boolean),
  command: Schema.optional(Schema.String),
  output: Schema.optional(Schema.String),
  exitCode: Schema.optional(Schema.Number),
})

type Message = typeof Message.Type

const Entry = Schema.Struct({
  type: Schema.String,
  id: Schema.String,
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  timestamp: Schema.optional(Schema.String),
  message: Schema.optional(Message),
  content: Schema.optional(Content),
  display: Schema.optional(Schema.Boolean),
})

const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(Entry))

const TITLE_KEYS = ["command", "path", "pattern", "query", "url", "description"]

const changed = (patch: string, sign: "+" | "-") =>
  patch
    .slice(patch.indexOf("@@"))
    .split("\n")
    .filter((line) => line.startsWith(sign)).length

const piEdits: EditOf = (toolName, input, detail) => {
  const path = T.field(input, ["path"])
  const patch = T.field(detail, ["patch"])

  if (path === undefined) return []

  if (toolName === "write") return [{ path, added: T.lineCount(T.field(input, ["content"]) ?? ""), removed: 0 }]

  return toolName === "edit" && patch !== undefined
    ? [{ path, added: changed(patch, "+"), removed: changed(patch, "-") }]
    : []
}

const textOf = (content: Content | undefined) =>
  Predicate.isString(content) ? content : (content ?? []).flatMap((block) => block.text ?? []).join("\n")

const userParts = (content: Content): Array<T.Part> =>
  Predicate.isString(content)
    ? [{ type: "text", text: content }]
    : content.map((block) =>
        block.type === "text"
          ? { type: "text", text: block.text ?? "" }
          : T.notice("unsupported", `a Pi ${block.type} block`),
      )

export const piTranscript: T.Decode = (lines) => {
  const transcript = transcriptBuilder("pi", piEdits)

  const entries = lines.map((line) => ({ ref: line.ref, entry: Option.getOrUndefined(decodeEntry(line.text)) }))

  const active = activeBranch(
    entries.flatMap(({ entry }) =>
      entry === undefined ? [] : [{ id: entry.id, parent: entry.parentId ?? undefined }],
    ),
  )

  const assistant = (ref: string, at: string | undefined, message: Message) => {
    const content = Predicate.isString(message.content) ? [] : (message.content ?? [])

    content.forEach((block, n) => {
      const part = `${ref}.${n}`

      if (block.type === "text")
        return block.text ? transcript.add(ref, at, { type: "text", text: block.text }) : undefined

      if (block.type === "thinking")
        return block.thinking ? transcript.add(ref, at, T.reasoning(part, block.thinking)) : undefined

      if (block.type === "toolCall" && block.id !== undefined && block.name !== undefined) {
        const input = block.arguments ?? {}

        const call = {
          ref: part,
          toolCallId: block.id,
          toolName: block.name,
          title: T.titleOf(input, TITLE_KEYS),
          input,
        }

        return transcript.add(ref, at, T.toolCall(call))
      }

      transcript.add(ref, at, T.notice("unsupported", `a Pi ${block.type} block`))
    })

    if (message.errorMessage) transcript.add(ref, at, { type: "text", text: message.errorMessage })
  }

  const said = (ref: string, at: string | undefined, message: Message) => {
    const { role, content, toolCallId, command, output = "" } = message

    if (role === "assistant") return assistant(ref, at, message)

    if (role === "user" && content !== undefined) return transcript.user(ref, at, userParts(content))

    if (role === "toolResult" && toolCallId !== undefined)
      return transcript.resolve(
        toolCallId,
        message.isError === true ? { error: textOf(content) } : { output: textOf(content) },
        message.details,
      )

    if (role === "bashExecution" && command !== undefined)
      transcript.user(
        ref,
        at,
        commandParts(ref, "bash", command, message.exitCode === 0 ? { output } : { error: output }),
      )
  }

  for (const { ref, entry } of entries) {
    if (entry === undefined) {
      transcript.add(ref, undefined, T.notice("unsupported", "a Pi transcript line vibest cannot read"))
      continue
    }

    if (!active.has(entry.id)) continue
    const at = entry.timestamp

    if (entry.type === "message" && entry.message !== undefined) said(ref, at, entry.message)

    if (entry.type === "custom_message" && entry.display === true && entry.content !== undefined)
      transcript.user(ref, at, userParts(entry.content))

    if (entry.type === "compaction") transcript.add(ref, at, T.notice("compacted", "The conversation was compacted"))
  }

  return transcript.messages
}

export const piSessionFile = (fs: FileSystem.FileSystem, source: Harness.TranscriptSource) =>
  Effect.gen(function* () {
    const root = yield* Config.String("PI_CODING_AGENT_DIR").pipe(Config.withDefault(`${source.userHome}/.pi/agent`))
    const folder = `${root}/sessions/--${source.directory.replace(/^\//, "").replace(/[/:\\]/g, "-")}--`
    const name = (yield* fs.readDirectory(folder)).find((file) => file.endsWith(`_${source.harnessSessionId}.jsonl`))

    return name === undefined ? undefined : `${folder}/${name}`
  }).pipe(Effect.orElseSucceed(() => undefined))

export const piTranscriptReader =
  (fs: FileSystem.FileSystem): Harness.TranscriptReader =>
  (source, from) =>
    Effect.flatMap(piSessionFile(fs, source), (file) =>
      file === undefined ? Effect.succeed([]) : fileTranscript(fs, () => file, piTranscript)(source, from),
    )
