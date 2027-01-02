import type { Harness } from "@vibest/plugin/builtin"
import { isJsonObject } from "@vibest/schema/json"
import { Detail, formatDelivery } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"
import { Base64 } from "effect/encoding"

import { countsIn, countsOf } from "./patch.ts"
import { edgesOf, openLines, sizeOf } from "./transcript-file.ts"
import { activeBranch, type Dialect, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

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
  toolCallId: Schema.optional(Schema.String),
  details: Schema.optional(
    Schema.Union([
      Schema.Struct({
        patch: Schema.optionalKey(Schema.Json),
        todos: Schema.optionalKey(Schema.Json),
        exitCode: Schema.optionalKey(Schema.Json),
        path: Schema.optionalKey(Schema.Json),
        diff: Schema.optionalKey(Schema.Json),
        perFileResults: Schema.optionalKey(Schema.Json),
      }),
      Schema.Json,
    ]),
  ),
  isError: Schema.optional(Schema.Boolean),
  synthetic: Schema.optional(Schema.Boolean),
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
  attribution: Schema.optional(Schema.String),
  customType: Schema.optional(Schema.String),
  data: Schema.optional(Schema.Json),
})

type Entry = typeof Entry.Type

const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(Entry))

const blocksOf = (content: Content | undefined): ReadonlyArray<Block> =>
  Predicate.isString(content) ? [{ type: "text", text: content }] : (content ?? [])

const BLOB = "blob:sha256:"

const isBlob = (data: string) => data.startsWith(BLOB)

const lightened = (message: Message): Message => {
  const isResult = message.role === "toolResult"

  const content = blocksOf(message.content).map((block) => ({
    ...block,
    ...(block.thinking && { thinking: "…" }),
    ...(block.data !== undefined && !isBlob(block.data) && { data: "", size: T.bytesIn(block.data) }),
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

const OMP_KINDS = {
  ...KINDS,
  glob: "search",
  ast_grep: "search",
  ast_edit: "edit",
  web_search: "web",
  task: "agent",
  eval: "command",
} as const

const OPENED = /^@@:open (.+)$/m

const OmpFile = Schema.Struct({ path: Schema.String, diff: Schema.String })

const decodeOmpEdit = Schema.decodeUnknownOption(
  Schema.Union([Schema.Struct({ perFileResults: Schema.Array(OmpFile) }), OmpFile]),
)

const ompEdits = ({ toolName, input, detail }: Step): ReadonlyArray<T.FileCounts> => {
  if (toolName !== "edit") return toolName === "write" ? piEdits({ toolName, input, detail }) : []
  const edit = Option.getOrUndefined(decodeOmpEdit(detail))

  if (edit === undefined) return []

  return ("perFileResults" in edit ? edit.perFileResults : [edit]).map(({ path, diff }) => ({
    path,
    ...countsOf([{ lines: diff.split("\n") }]),
  }))
}

const piEdits = ({ toolName, input, detail }: Step): ReadonlyArray<T.FileCounts> => {
  const path = T.field(input, ["path"])
  const patch = T.field(detail, ["patch"])

  if (path === undefined) return []

  if (toolName === "write") return [{ path }]

  return toolName === "edit" && patch !== undefined ? [{ path, ...countsIn(patch) }] : []
}

const EXIT_CODE = /Command exited with code (\d+)$/

const exitCodeOf = (details: Schema.Json | undefined) =>
  isJsonObject(details) && Predicate.isNumber(details.exitCode) ? details.exitCode : undefined

const decodeJobs = Schema.decodeUnknownOption(
  Schema.Struct({ jobs: Schema.Array(Schema.Struct({ label: Schema.String })) }),
)

const reportTitle = ({ customType, details }: Entry) =>
  Option.match(decodeJobs(details), {
    onNone: () => customType ?? "Notice",
    onSome: ({ jobs }) => jobs.map((job) => job.label).join(", "),
  })

const attachedOf = ({ type, data, mimeType, size }: Block): T.Attached | undefined =>
  type === "image" && data !== undefined && !isBlob(data) && mimeType !== undefined
    ? { mediaType: mimeType, url: `data:${mimeType};base64,${data}`, size }
    : undefined

const SKILL = /^<skill name="([^"]+)" location="[^"]+">\n[\s\S]*?\n<\/skill>(?:\n\n([\s\S]+))?$/

const asTyped = (text: string) =>
  text.replace(SKILL, (_all, name: string, rest = "") => `/skill:${name} ${rest}`.trim())

const textOf = (content: Content | undefined) =>
  blocksOf(content)
    .flatMap((block) => block.text ?? [])
    .join("\n")

const PI = { harness: "pi", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: piEdits }

const OMP = { harness: "omp", kinds: OMP_KINDS, titleKeys: TITLE_KEYS, editsOf: ompEdits }

export const piTranscript = (
  entries: ReadonlyArray<ReturnType<typeof piLine>>,
  shown?: string,
  dialect: Dialect = PI,
) => {
  const transcript = transcriptBuilder(dialect)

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
          ? { type: "text", text: asTyped(block.text ?? "") }
          : T.notice("unsupported", `a Pi ${block.type} block`)
      }),
    )

  const assistant = (ref: string, at: string | undefined, message: Message) => {
    blocksOf(message.content).forEach((block, n) => {
      const part = `${ref}.${n}`

      if (block.type === "text")
        return block.text ? transcript.add(ref, at, { type: "text", text: block.text }) : undefined

      if (block.type === "thinking") return block.thinking ? transcript.add(ref, at, T.reasoning(part)) : undefined

      if (block.type === "toolCall" && block.id !== undefined && block.name !== undefined) {
        const opened = OPENED.exec(T.field(block.arguments, ["input"]) ?? "")?.[1]

        return transcript.call(ref, at, {
          ref: part,
          toolCallId: block.id,
          toolName: block.name,
          input: opened === undefined ? (block.arguments ?? {}) : { path: opened },
        })
      }

      transcript.add(ref, at, T.notice("unsupported", `a Pi ${block.type} block`))
    })
  }

  const said = (ref: string, at: string | undefined, message: Message) => {
    const { role, content, toolCallId, details, command, output = "", exitCode } = message

    if (role === "assistant") return assistant(ref, at, message)

    if (role === "user" && content !== undefined) return message.synthetic ? undefined : user(ref, at, content)

    if (role === "toolResult" && toolCallId !== undefined) {
      const failed = message.isError === true
      const exit = failed ? EXIT_CODE.exec(textOf(content)) : null

      return transcript.resolve(toolCallId, {
        at,
        failed,
        output: () => textOf(content),
        detail: details,
        exitCode: exit === null ? exitCodeOf(details) : Number(exit[1]),
        files: blocksOf(content).flatMap((block) => attachedOf(block) ?? []),
      })
    }

    if (role !== "bashExecution" || command === undefined) return
    transcript.ran(ref, message.timestamp, "bash", command)
    transcript.resolve(ref, { at, failed: exitCode === undefined, output: () => output, exitCode })
  }

  const custom = (ref: string, entry: Entry) => {
    const { timestamp, content, details } = entry

    if (content === undefined) return
    const delivery = Option.getOrUndefined(decodeDelivery(details))

    if (delivery === undefined && entry.attribution === "agent")
      return transcript.reported(ref, timestamp, reportTitle(entry))

    if (delivery === undefined) return user(ref, timestamp, content)
    user(ref, timestamp, formatDelivery(delivery.detail))
    transcript.given(textOf(content), delivery.ids)
    transcript.anchored(ref, entry.id)
  }

  for (const { ref, entry } of entries) {
    if (entry === undefined) {
      transcript.add(ref, undefined, T.notice("unsupported", "a Pi transcript line Vibest cannot read"))
      continue
    }

    if (!active.has(entry.id)) continue

    if (entry.type === "message" && entry.message !== undefined) said(ref, entry.timestamp, entry.message)

    if (entry.type === "custom_message" && entry.display === true) custom(ref, entry)

    if (entry.type === "message" && entry.message?.role === "user") transcript.anchored(ref, entry.id)

    const plan =
      entry.type === "custom" && entry.customType === "vibest-plan" ? T.field(entry.data, ["plan"]) : undefined

    if (plan !== undefined) transcript.add(ref, entry.timestamp, { type: "text", text: plan })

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

export const ompTranscript = (entries: ReadonlyArray<ReturnType<typeof piLine>>, shown?: string) =>
  piTranscript(entries, shown, OMP)

const blobsRead = (fs: FileSystem.FileSystem, blobs: string) =>
  Effect.fn("ompBlobs")(function* ({ ref, entry }: ReturnType<typeof piLine>) {
    const content = entry?.message?.content

    if (entry?.message === undefined || content === undefined || Predicate.isString(content)) return { ref, entry }

    const read = yield* Effect.forEach(content, (block) =>
      block.data === undefined || !isBlob(block.data)
        ? Effect.succeed(block)
        : fs.readFile(`${blobs}/${block.data.slice(BLOB.length)}`).pipe(
            Effect.map((bytes) => ({ ...block, data: Base64.encode(bytes), size: bytes.length })),
            Effect.orElseSucceed(() => block),
          ),
    )

    return { ref, entry: { ...entry, message: { ...entry.message, content: read } } }
  })

const ompHome = ({ userHome, configDir }: Harness.TranscriptSource) => configDir ?? `${userHome}/.omp/agent`

const TITLE_LINE = '{"type":"title"'

export const ompReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => {
  const conversationFile = (source: Harness.TranscriptSource) => {
    const sessions = `${ompHome(source)}/sessions`

    return Effect.flatMap(fs.readDirectory(sessions), (folders) =>
      Effect.forEach(folders, (folder) =>
        fs.readDirectory(`${sessions}/${folder}`).pipe(
          Effect.map((names) => names.find((name) => name.endsWith(`_${source.harnessSessionId}.jsonl`))),
          Effect.map((name) => name && `${sessions}/${folder}/${name}`),
          Effect.orElseSucceed(() => undefined),
        ),
      ),
    ).pipe(
      Effect.map((found) => found.find((each) => each !== undefined)),
      Effect.orElseSucceed(() => undefined),
    )
  }

  return {
    configDirEnv: "PI_CODING_AGENT_DIR",
    file: conversationFile,
    version: sizeOf(fs),
    open: (file, ...rest) => {
      const blobs = `${file.split("/").slice(0, -3).join("/")}/blobs`

      return openLines(
        fs,
        piLine,
        (lines, shown) =>
          Effect.forEach(lines, blobsRead(fs, blobs)).pipe(
            Effect.map((entries) => ({ messages: ompTranscript(entries, shown) })),
          ),
        [TITLE_LINE],
      )(file, ...rest)
    },
  }
}
