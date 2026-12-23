import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Config, Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { creating } from "./patch.ts"
import { fileTranscript } from "./transcript-file.ts"
import { activeBranch, type Attached, type FileChange, type Step, transcriptBuilder } from "./transcript.ts"

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  thinking: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  arguments: Schema.optional(Schema.Json),
  data: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
})

type Block = typeof Block.Type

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

const KINDS = {
  bash: "command",
  edit: "edit",
  write: "edit",
  read: "read",
  grep: "search",
  find: "search",
  ls: "search",
} as const

const piEdits = ({ toolName, input, detail }: Step): ReadonlyArray<FileChange> => {
  const path = T.field(input, ["path"])

  const patch =
    toolName === "write" && path !== undefined
      ? creating(path, T.field(input, ["content"]) ?? "")
      : toolName === "edit"
        ? T.field(detail, ["patch"])
        : undefined

  return path === undefined || patch === undefined ? [] : [{ path, patch }]
}

const EXIT_CODE = /Command exited with code (\d+)$/

const exitCodeOf = (output: string) => {
  const code = EXIT_CODE.exec(output)?.[1]

  return code === undefined ? undefined : Number(code)
}

const attachedOf = ({ type, data, mimeType }: Block): Attached | undefined =>
  type === "image" && data !== undefined && mimeType !== undefined
    ? { mediaType: mimeType, url: `data:${mimeType};base64,${data}` }
    : undefined

const filesOf = (content: Content | undefined) =>
  Predicate.isString(content) ? [] : (content ?? []).flatMap((block) => attachedOf(block) ?? [])

const textOf = (content: Content | undefined) =>
  Predicate.isString(content) ? content : (content ?? []).flatMap((block) => block.text ?? []).join("\n")

const userParts = (ref: string, content: Content): Array<T.Part> =>
  Predicate.isString(content)
    ? [{ type: "text", text: content }]
    : content.map((block, n) => {
        const file = attachedOf(block)

        if (file !== undefined) return T.file(`${ref}.${n}`, file.mediaType, file.url)

        return block.type === "text"
          ? { type: "text", text: block.text ?? "" }
          : T.notice("unsupported", `a Pi ${block.type} block`)
      })

export const piTranscript: T.Decode = (lines) => {
  const transcript = transcriptBuilder({ harness: "pi", kinds: KINDS, edits: piEdits })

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

      if (block.type === "toolCall" && block.id !== undefined && block.name !== undefined)
        return transcript.call(ref, at, {
          ref: part,
          toolCallId: block.id,
          toolName: block.name,
          input: block.arguments ?? {},
        })

      transcript.add(ref, at, T.notice("unsupported", `a Pi ${block.type} block`))
    })

    if (message.errorMessage) transcript.add(ref, at, { type: "text", text: message.errorMessage })
  }

  const said = (ref: string, at: string | undefined, message: Message) => {
    const { role, content, toolCallId, command, output = "" } = message

    if (role === "assistant") return assistant(ref, at, message)

    if (role === "user" && content !== undefined) return transcript.user(ref, at, userParts(ref, content))

    if (role === "toolResult" && toolCallId !== undefined) {
      const text = textOf(content)
      const failed = message.isError === true

      return transcript.resolve(toolCallId, failed ? { error: text } : { output: text }, {
        at,
        detail: message.details,
        files: filesOf(content),
        exitCode: failed ? exitCodeOf(text) : undefined,
      })
    }

    if (role !== "bashExecution" || command === undefined) return
    transcript.ran(ref, at, "bash", command)
    transcript.resolve(ref, message.exitCode === undefined ? { error: output } : { output }, {
      exitCode: message.exitCode,
    })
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
      transcript.user(ref, at, userParts(ref, entry.content))

    if (entry.type === "compaction") transcript.add(ref, at, T.notice("compacted", "The conversation was compacted"))
  }

  return transcript.messages
}

const sessionFile = (fs: FileSystem.FileSystem, source: Harness.TranscriptSource) =>
  Effect.gen(function* () {
    const root = yield* Config.String("PI_CODING_AGENT_DIR").pipe(Config.withDefault(`${source.userHome}/.pi/agent`))
    const folder = `${root}/sessions/--${source.directory.replace(/^\//, "").replace(/[/:\\]/g, "-")}--`
    const name = (yield* fs.readDirectory(folder)).find((file) => file.endsWith(`_${source.harnessSessionId}.jsonl`))

    return name === undefined ? undefined : `${folder}/${name}`
  }).pipe(Effect.orElseSucceed(() => undefined))

export const piTranscriptReader =
  (fs: FileSystem.FileSystem): Harness.TranscriptReader =>
  (source, from) =>
    Effect.flatMap(sessionFile(fs, source), (file) =>
      file === undefined ? Effect.succeed([]) : fileTranscript(fs, () => file, piTranscript)(source, from),
    )
