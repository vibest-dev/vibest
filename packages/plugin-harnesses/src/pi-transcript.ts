import type { Harness } from "@vibest/plugin/builtin"
import { Detail, formatDelivery } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { countsIn } from "./patch.ts"
import { edgesOf, openLines, sizeOf } from "./transcript-file.ts"
import { activeBranch, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  thinking: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  arguments: Schema.optional(Schema.Json),
  data: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
  size: Schema.optional(Schema.Int),
})

type Block = typeof Block.Type

const Content = Schema.Union([Schema.String, Schema.Array(Block)])

type Content = typeof Content.Type

const Message = Schema.Struct({
  role: Schema.String,
  content: Schema.optional(Content),
  stopReason: Schema.optional(Schema.String),
  errorMessage: Schema.optional(Schema.String),
  toolCallId: Schema.optional(Schema.String),
  details: Schema.optional(
    Schema.Union([
      Schema.Struct({ patch: Schema.optionalKey(Schema.Json), todos: Schema.optionalKey(Schema.Json) }),
      Schema.Json,
    ]),
  ),
  isError: Schema.optional(Schema.Boolean),
  command: Schema.optional(Schema.String),
  output: Schema.optional(Schema.String),
  exitCode: Schema.optional(Schema.Number),
  timestamp: Schema.optional(Schema.Number),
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
  details: Schema.optional(Schema.Json),
})

type Entry = typeof Entry.Type

const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(Entry))

const blocksOf = (content: Content | undefined): ReadonlyArray<Block> =>
  Predicate.isString(content) ? [{ type: "text", text: content }] : (content ?? [])

const lightened = (message: Message): Message => {
  const isResult = message.role === "toolResult"

  const content = blocksOf(message.content).map((block) => ({
    ...block,
    ...(block.thinking && { thinking: "…" }),
    ...(block.data !== undefined && { data: "", size: T.bytesIn(block.data) }),
    ...(isResult && block.text !== undefined && { text: edgesOf(block.text) }),
  }))

  return { ...message, content, output: message.output && edgesOf(message.output) }
}

export const piLine = ({ ref, text }: T.Line, isWhole: boolean) => {
  const entry = Option.getOrUndefined(decodeEntry(text))

  if (isWhole || entry?.message === undefined) return { ref, entry }

  return { ref, entry: { ...entry, message: lightened(entry.message) } }
}

const decodeDelivery = Schema.decodeUnknownOption(
  Schema.Struct({ ids: Schema.optional(Schema.Array(Schema.Int)), detail: Schema.Array(Detail) }),
)

const KINDS = {
  bash: "command",
  edit: "edit",
  write: "edit",
  read: "read",
  grep: "search",
  find: "search",
  ls: "search",
} as const

const piEdits = ({ toolName, input, detail }: Step): ReadonlyArray<T.FileCounts> => {
  const path = T.field(input, ["path"])
  const patch = T.field(detail, ["patch"])

  if (path === undefined) return []

  if (toolName === "write") return [{ path }]

  return toolName === "edit" && patch !== undefined ? [{ path, ...countsIn(patch) }] : []
}

const EXIT_CODE = /Command exited with code (\d+)$/

const attachedOf = ({ type, data, mimeType, size }: Block): T.Attached | undefined =>
  type === "image" && data !== undefined && mimeType !== undefined
    ? { mediaType: mimeType, url: `data:${mimeType};base64,${data}`, size }
    : undefined

const textOf = (content: Content | undefined) =>
  blocksOf(content)
    .flatMap((block) => block.text ?? [])
    .join("\n")

export const piTranscript = (entries: ReadonlyArray<ReturnType<typeof piLine>>, shown?: string) => {
  const transcript = transcriptBuilder({ harness: "pi", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: piEdits })

  const active = activeBranch(
    entries.flatMap(({ entry }) =>
      entry === undefined ? [] : [{ id: entry.id, parent: entry.parentId ?? undefined }],
    ),
    entries.find(({ ref }) => ref === shown)?.entry?.id,
  )

  const user = (ref: string, at: string | undefined, content: Content) =>
    transcript.user(
      ref,
      at,
      blocksOf(content).map((block, n) => {
        const attached = attachedOf(block)

        if (attached !== undefined) return T.file(`${ref}.${n}`, attached)

        return block.type === "text"
          ? { type: "text", text: block.text ?? "" }
          : T.notice("unsupported", `a Pi ${block.type} block`)
      }),
    )

  const assistant = (ref: string, at: string | undefined, message: Message) => {
    blocksOf(message.content).forEach((block, n) => {
      const part = `${ref}.${n}`

      if (block.type === "text")
        return block.text ? transcript.add(ref, at, { type: "text", text: block.text }) : undefined

      if (block.type === "thinking") return block.thinking ? transcript.add(ref, at, T.reasoning(part)) : undefined

      if (block.type === "toolCall" && block.id !== undefined && block.name !== undefined)
        return transcript.call(ref, at, {
          ref: part,
          toolCallId: block.id,
          toolName: block.name,
          input: block.arguments ?? {},
        })

      transcript.add(ref, at, T.notice("unsupported", `a Pi ${block.type} block`))
    })

    if (message.errorMessage && message.stopReason !== "aborted")
      transcript.add(ref, at, { type: "text", text: message.errorMessage })
  }

  const said = (ref: string, at: string | undefined, message: Message) => {
    const { role, content, toolCallId, details, command, output = "", exitCode } = message

    if (role === "assistant") return assistant(ref, at, message)

    if (role === "user" && content !== undefined) return user(ref, at, content)

    if (role === "toolResult" && toolCallId !== undefined) {
      const failed = message.isError === true
      const exit = failed ? EXIT_CODE.exec(textOf(content)) : null

      return transcript.resolve(toolCallId, {
        at,
        failed,
        output: () => textOf(content),
        detail: details,
        exitCode: exit === null ? undefined : Number(exit[1]),
        files: blocksOf(content).flatMap((block) => attachedOf(block) ?? []),
      })
    }

    if (role !== "bashExecution" || command === undefined) return
    transcript.ran(ref, message.timestamp, "bash", command)
    transcript.resolve(ref, { at, failed: exitCode === undefined, output: () => output, exitCode })
  }

  const custom = (ref: string, { timestamp, content, details }: Entry) => {
    if (content === undefined) return
    const delivery = Option.getOrUndefined(decodeDelivery(details))

    if (delivery === undefined) return user(ref, timestamp, content)
    user(ref, timestamp, formatDelivery(delivery.detail))
    transcript.given(textOf(content), delivery.ids)
  }

  for (const { ref, entry } of entries) {
    if (entry === undefined) {
      transcript.add(ref, undefined, T.notice("unsupported", "a Pi transcript line Vibest cannot read"))
      continue
    }

    if (!active.has(entry.id)) continue

    if (entry.type === "message" && entry.message !== undefined) said(ref, entry.timestamp, entry.message)

    if (entry.type === "custom_message" && entry.display === true) custom(ref, entry)

    if (entry.type === "compaction")
      transcript.add(ref, entry.timestamp, T.notice("compacted", "The conversation was compacted"))
  }

  return transcript.messages
}

const folderOf = ({ userHome, configDir, directory }: Harness.TranscriptSource) =>
  `${configDir ?? `${userHome}/.pi/agent`}/sessions/--${directory.replace(/^\//, "").replace(/[/:\\]/g, "-")}--`

export const piReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  configDirEnv: "PI_CODING_AGENT_DIR",
  file: (source) => {
    const folder = folderOf(source)

    return fs.readDirectory(folder).pipe(
      Effect.map((names) => names.find((name) => name.endsWith(`_${source.harnessSessionId}.jsonl`))),
      Effect.map((name) => name && `${folder}/${name}`),
      Effect.orElseSucceed(() => undefined),
    )
  },
  version: sizeOf(fs),
  open: openLines(fs, piLine, (entries, shown) => Effect.sync(() => ({ messages: piTranscript(entries, shown) }))),
})
