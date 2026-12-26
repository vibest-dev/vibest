import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

import { openCodeSession } from "./opencode.ts"
import { countsIn, countsOf, replacing } from "./patch.ts"
import { SqliteFile } from "./sqlite-file.ts"
import { type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Failure = Schema.Struct({ type: Schema.optional(Schema.String), message: Schema.String })

const Time = Schema.Struct({ created: Schema.Number, completed: Schema.optional(Schema.Number) })

const Stored = Schema.Struct({
  data: Schema.optional(Schema.String),
  uri: Schema.optional(Schema.String),
  mime: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
})

type Stored = typeof Stored.Type

const Output = Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String), ...Stored.fields })

const State = Schema.Struct({
  status: Schema.String,
  input: Schema.optional(Schema.Json),
  content: Schema.optional(Schema.Array(Output)),
  metadata: Schema.optional(Schema.Json),
})

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  state: Schema.optional(State),
  time: Schema.optional(Time),
})

type Block = typeof Block.Type

const Data = Schema.Struct({
  text: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  metadata: Schema.optional(
    Schema.Struct({
      vibest: Schema.optional(Schema.Struct({ ids: Schema.optional(Schema.Array(Schema.Int)) })),
    }),
  ),
  files: Schema.optional(Schema.Array(Stored)),
  time: Schema.optional(Time),
  name: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  exit: Schema.optional(Schema.NullOr(Schema.Number)),
  output: Schema.optional(Schema.Struct({ output: Schema.String })),
  content: Schema.optional(Schema.Array(Block)),
  error: Schema.optional(Failure),
})

type Data = typeof Data.Type

interface MessageRow {
  readonly id: string
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data: string
}

const decodeData = Schema.decodeUnknownOption(Schema.fromJsonString(Data))

const decodeRevert = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ messageID: Schema.String })))

const decodeBlock = Schema.decodeUnknownOption(Schema.fromJsonString(Block))

const UNREADABLE: Block = { type: "unreadable" }

const KINDS = {
  shell: "command",
  edit: "edit",
  write: "edit",
  patch: "edit",
  read: "read",
  grep: "search",
  glob: "search",
  webfetch: "web",
  websearch: "web",
  subagent: "agent",
} as const

const decodeChanges = Schema.decodeUnknownOption(
  Schema.Struct({
    files: Schema.Array(Schema.Struct({ file: Schema.String, patch: Schema.String })),
  }),
)

const CREATED = "Created file"

const opencodeEdits = ({ toolName, input, detail, output }: Step): ReadonlyArray<T.FileCounts> => {
  const changes = Option.getOrUndefined(decodeChanges(detail))

  if (changes !== undefined) return changes.files.map(({ file, patch }) => ({ path: file, ...countsIn(patch) }))

  const path = T.field(input, ["path"])

  if (toolName !== "write" || path === undefined) return []

  return [
    output?.().startsWith(CREATED)
      ? { path, ...countsOf([replacing("", T.field(input, ["content"]) ?? "")]) }
      : { path },
  ]
}

const PATCHED = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm

const inputOf = (input: Schema.Json): Schema.Json => {
  const patchText = T.field(input, ["patchText"]) ?? ""
  const [path, ...more] = [...patchText.matchAll(PATCHED)].flatMap(([, file]) => file ?? [])

  if (path === undefined) return input

  return more.length === 0 ? { path } : { description: `${more.length + 1} files` }
}

const decodeExit = Schema.decodeUnknownOption(Schema.Struct({ exit: Schema.Int }))

const outputOf = (state: typeof State.Type) => (state.content ?? []).flatMap((block) => block.text ?? []).join("\n")

const MEDIA = "media:"

const NAMED = /media:(\w+)/g

const before: SqliteFile.Store["before"] = Effect.fnUntraced(function* (conversation, place, count) {
  const sql = yield* SqlClient.SqlClient

  const [row] = yield* sql<{ readonly seq: number }>`
    SELECT seq FROM session_message WHERE session_id = ${openCodeSession(conversation)} AND seq < ${place}
    ORDER BY seq DESC LIMIT 1 OFFSET ${count}`

  return row === undefined ? 0 : row.seq + 1
})

const after: SqliteFile.Store["after"] = Effect.fnUntraced(function* (conversation, place, count) {
  const sql = yield* SqlClient.SqlClient

  const [row] = yield* sql<{ readonly seq: number }>`
    SELECT seq FROM session_message WHERE session_id = ${openCodeSession(conversation)} AND seq >= ${place}
    ORDER BY seq LIMIT 1 OFFSET ${count}`

  return row?.seq
})

const read: SqliteFile.Store["read"] = Effect.fnUntraced(function* (conversation, from, to) {
  const sql = yield* SqlClient.SqlClient
  const session = openCodeSession(conversation)

  const [state] = yield* sql<{ readonly revert: string | null }>`SELECT revert FROM session_v2 WHERE id = ${session}`
  const undone = Option.getOrUndefined(decodeRevert(state?.revert))

  const [first] =
    undone === undefined
      ? []
      : yield* sql<{ readonly seq: number }>`SELECT seq FROM session_message WHERE id = ${undone.messageID}`

  const until = Math.min(to, first?.seq ?? SqliteFile.END)

  const rows = yield* sql<MessageRow>`
    SELECT id, type, seq, time_created AS time, data FROM session_message
    WHERE session_id = ${session} AND seq >= ${from} AND seq < ${until} ORDER BY seq`

  const parts = yield* sql<{ readonly message: string; readonly data: string }>`
    SELECT part.message_id AS message, json_set(part.data, '$.type', part.type) AS data
    FROM session_part part JOIN session_message message ON message.id = part.message_id
    WHERE message.session_id = ${session} AND message.seq >= ${from} AND message.seq < ${until}
    ORDER BY part.ordinal`

  const named = [...rows, ...parts].flatMap(({ data }) => [...data.matchAll(NAMED)].flatMap(([, hash]) => hash ?? []))

  const media =
    named.length === 0
      ? []
      : yield* sql<{ readonly hash: string; readonly size: number }>`
          SELECT hash, length(data) AS size FROM blob WHERE hash IN (SELECT value FROM json_each(${JSON.stringify(named)}))`

  const sizes = new Map(media.map(({ hash, size }) => [`${MEDIA}${hash}`, size]))
  const partsOf = Map.groupBy(parts, (part) => part.message)

  const attachedOf = ({ data, uri = "", mime, name }: Stored): ReadonlyArray<T.Attached> => {
    if (mime === undefined) return []
    const url = data === undefined ? uri : `data:${mime};base64,${data}`
    const size = sizes.get(uri)

    return size !== undefined || url.startsWith("data:") ? [{ mediaType: mime, url, filename: name, size }] : []
  }

  const transcript = transcriptBuilder({
    harness: "opencode",
    kinds: KINDS,
    titleKeys: TITLE_KEYS,
    editsOf: opencodeEdits,
  })

  const add = (ref: string, time: number, block: Block, n: number) => {
    const part = `${ref}.${n}`

    if (block.type === "text")
      return block.text ? transcript.add(ref, time, { type: "text", text: block.text }) : undefined

    if (block.type === "reasoning") return block.text ? transcript.add(ref, time, T.reasoning(part)) : undefined

    if (block.type !== "tool" || block.name === undefined || block.state === undefined)
      return transcript.add(ref, time, T.notice("unsupported", `an OpenCode ${block.type} block`))

    const { id: toolCallId = part, name: toolName, state } = block
    transcript.call(ref, block.time?.created ?? time, {
      ref: part,
      toolCallId,
      toolName,
      input: inputOf(state.input ?? {}),
    })

    if (state.status === "completed" || state.status === "error")
      transcript.resolve(toolCallId, {
        at: block.time?.completed,
        failed: state.status === "error",
        output: () => outputOf(state),
        detail: state.metadata,
        exitCode: Option.getOrUndefined(decodeExit(state.metadata))?.exit,
        files: (state.content ?? []).flatMap(attachedOf),
      })
  }

  const synthetic = (ref: string, time: number, { text = "", description, metadata }: Data) => {
    if (metadata?.vibest !== undefined) {
      transcript.user(ref, time, [{ type: "text", text: description ?? text }])
      transcript.given(text, metadata.vibest.ids)
    } else if (description !== undefined) transcript.reported(ref, time, description)
  }

  const shell = (ref: string, time: number, data: Data) => {
    const exitCode = data.exit ?? undefined
    transcript.ran(ref, time, "shell", data.command ?? "")

    if (data.status !== "running")
      transcript.resolve(ref, {
        at: data.time?.completed,
        failed: exitCode === undefined,
        output: () => data.output?.output ?? "",
        exitCode,
      })
  }

  const assistant = (row: MessageRow, ref: string, data: Data) => {
    const stored = (partsOf.get(row.id) ?? []).map((part) => Option.getOrElse(decodeBlock(part.data), () => UNREADABLE))

    ;[...stored, ...(data.content ?? [])].forEach((block, n) => add(ref, row.time, block, n))

    if (data.error !== undefined && data.error.type !== "aborted")
      transcript.add(ref, row.time, { type: "text", text: data.error.message })
  }

  for (const row of rows) {
    const { time } = row
    const ref = T.refAt(conversation, row.seq)
    const data = Option.getOrUndefined(decodeData(row.data))

    if (data === undefined) {
      transcript.add(ref, time, T.notice("unsupported", `an OpenCode ${row.type} entry Vibest cannot read`))
      continue
    }

    switch (row.type) {
      case "user":
        transcript.user(ref, time, [
          { type: "text", text: data.text ?? "" },
          ...(data.files ?? []).flatMap(attachedOf).map((file, n) => T.file(`${ref}.${n}`, file)),
        ])

        if (data.metadata?.vibest !== undefined) transcript.given(data.text ?? "", data.metadata.vibest.ids)
        break
      case "synthetic":
        synthetic(ref, time, data)
        break
      case "skill":
        transcript.user(ref, time, [{ type: "text", text: `/${data.name ?? ""}` }])
        break
      case "shell":
        shell(ref, time, data)
        break
      case "assistant":
        assistant(row, ref, data)
        break
      case "compaction":
        if (data.status === "completed")
          transcript.add(ref, time, T.notice("compacted", "The conversation was compacted"))
    }
  }

  return transcript.messages
})

const version = Effect.fnUntraced(function* (conversation: string) {
  const sql = yield* SqlClient.SqlClient

  const [row] = yield* sql<{ readonly seq: number }>`
    SELECT seq FROM event_sequence WHERE aggregate_id = ${openCodeSession(conversation)}`

  return row?.seq
})

const blobData = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient
  const [blob] = yield* sql<{ readonly data: Uint8Array }>`SELECT data FROM blob WHERE hash = ${hash}`

  return blob?.data
})

export const opencodeReader = (sqlite: SqliteFile.Interface): Harness.TranscriptReader => ({
  configDirEnv: "XDG_DATA_HOME",
  file: ({ userHome, configDir }) => Effect.succeed(`${configDir ?? `${userHome}/.local/share`}/opencode/opencode.db`),
  version: SqliteFile.versionIn(sqlite, version),
  open: SqliteFile.openStore(sqlite, { harness: "opencode", count: 64, before, after, read }),
  attachment: (file, url) =>
    blobData(url.slice(MEDIA.length)).pipe(
      Effect.provide(sqlite(file)),
      Effect.orElseSucceed(() => undefined),
    ),
})
