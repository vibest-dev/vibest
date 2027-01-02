import type { Harness } from "@vibest/plugin/builtin"
import { Json } from "@vibest/schema/json"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

import { SqliteFile } from "./sqlite-file.ts"
import { type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const File = Schema.Struct({ mime: Schema.String, url: Schema.String, filename: Schema.optional(Schema.String) })

const Part = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  synthetic: Schema.optional(Schema.Boolean),
  ignored: Schema.optional(Schema.Boolean),
  metadata: Schema.optional(
    Schema.Struct({
      vibest: Schema.optional(Schema.Struct({ ids: Schema.optional(Schema.Array(Schema.Int)) })),
    }),
  ),
  mime: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  filename: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  callID: Schema.optional(Schema.String),
  state: Schema.optional(
    Schema.Struct({
      status: Schema.String,
      input: Schema.optional(Schema.Json),
      output: Schema.optional(Schema.String),
      error: Schema.optional(Schema.String),
      metadata: Schema.optional(Schema.Json),
      attachments: Schema.optional(Schema.Array(File)),
      time: Schema.optional(Schema.Struct({ start: Schema.Number, end: Schema.optional(Schema.Number) })),
    }),
  ),
})

type Part = typeof Part.Type

const Message = Schema.Struct({
  role: Schema.String,
  summary: Schema.optional(Schema.Unknown),
})

const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(Message))

const decodePart = Schema.decodeUnknownOption(Schema.fromJsonString(Part))

const decodeRevert = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ messageID: Schema.String })))

const UNREADABLE: Part = { type: "unreadable" }

const KINDS = {
  bash: "command",
  background_process: "command",
  edit: "edit",
  write: "edit",
  apply_patch: "edit",
  read: "read",
  grep: "search",
  glob: "search",
  webfetch: "web",
  websearch: "web",
  task: "agent",
} as const

const FileDiff = Schema.Struct({
  file: Schema.optional(Schema.String),
  filePath: Schema.optional(Schema.String),
  additions: Schema.Number,
  deletions: Schema.Number,
})

const decodeChanges = Schema.decodeUnknownOption(
  Schema.Struct({
    filediff: Schema.optional(FileDiff),
    files: Schema.optional(Schema.Array(FileDiff)),
  }),
)

const kiloEdits = ({ detail }: Step) => countsOfChanges(detail)

const editedBy = (detail: Schema.Json | undefined) => countsOfChanges(detail).map(({ path }) => path)

const countsOfChanges = (detail: Schema.Json | undefined): ReadonlyArray<T.FileCounts> => {
  const changes = Option.getOrUndefined(decodeChanges(detail))
  const files = changes?.files ?? (changes?.filediff === undefined ? [] : [changes.filediff])

  return files.flatMap(({ file, filePath, additions, deletions }) => {
    const path = filePath ?? file

    return path === undefined ? [] : [{ path, added: additions, removed: deletions }]
  })
}

const decodeQuestion = Schema.decodeUnknownOption(
  Schema.Struct({ questions: Schema.NonEmptyArray(Schema.Struct({ question: Schema.String })) }),
)

const inputOf = (toolName: string, input: Schema.Json): Schema.Json => {
  if (toolName === "question")
    return Option.match(decodeQuestion(input), {
      onNone: () => input,
      onSome: ({ questions }) => ({ description: questions[0].question }),
    })

  if (toolName === "apply_patch") return { description: "patch" }

  const path = T.field(input, ["filePath"])

  return path === undefined || !Json.isJsonObject(input) ? input : { ...input, file_path: path }
}

const decodeExit = Schema.decodeUnknownOption(Schema.Struct({ exit: Schema.Int }))

const decodePlan = Schema.decodeUnknownOption(Schema.Struct({ plan: Schema.String }))

const SHELL = "The following tool was executed by the user"

interface MessageRow {
  readonly id: string
  readonly place: number
  readonly time: number
  readonly data: string
}

const before: SqliteFile.Store["before"] = Effect.fnUntraced(function* (conversation, place, count) {
  const sql = yield* SqlClient.SqlClient

  const [row] = yield* sql<{ readonly place: number }>`
    SELECT rowid AS place FROM message WHERE session_id = ${conversation} AND rowid < ${place}
    ORDER BY rowid DESC LIMIT 1 OFFSET ${count}`

  return row === undefined ? 0 : row.place + 1
})

const after: SqliteFile.Store["after"] = Effect.fnUntraced(function* (conversation, place, count) {
  const sql = yield* SqlClient.SqlClient

  const [row] = yield* sql<{ readonly place: number }>`
    SELECT rowid AS place FROM message WHERE session_id = ${conversation} AND rowid >= ${place}
    ORDER BY rowid LIMIT 1 OFFSET ${count}`

  return row?.place
})

const read: SqliteFile.Store["read"] = Effect.fnUntraced(function* (conversation, from, to) {
  const sql = yield* SqlClient.SqlClient

  const [session] = yield* sql<{ readonly revert: string | null }>`
      SELECT revert FROM session WHERE id = ${conversation}`

  const undone = Option.getOrUndefined(decodeRevert(session?.revert))

  const [first] =
    undone === undefined
      ? []
      : yield* sql<{ readonly place: number }>`SELECT rowid AS place FROM message WHERE id = ${undone.messageID}`

  const until = Math.min(to, first?.place ?? SqliteFile.END)

  const rows = yield* sql<MessageRow>`
      SELECT id, rowid AS place, time_created AS time, data FROM message
      WHERE session_id = ${conversation} AND rowid >= ${from} AND rowid < ${until} ORDER BY rowid`

  const parts = yield* sql<{ readonly message: string; readonly data: string }>`
      SELECT part.message_id AS message, part.data AS data
      FROM part JOIN message ON message.id = part.message_id
      WHERE message.session_id = ${conversation} AND message.rowid >= ${from} AND message.rowid < ${until}
      ORDER BY part.id`

  const partsOf = Map.groupBy(parts, (part) => part.message)
  const transcript = transcriptBuilder({ harness: "kilo", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: kiloEdits })
  const written = new Map<string, string>()
  let shell = false

  for (const row of rows) {
    const { time } = row
    const ref = T.refAt(conversation, row.place)
    const message = Option.getOrUndefined(decodeMessage(row.data))

    const stored = (partsOf.get(row.id) ?? []).map((part) => Option.getOrElse(decodePart(part.data), () => UNREADABLE))

    if (message === undefined) {
      transcript.add(ref, time, T.notice("unsupported", "a Kilo entry Vibest cannot read"))
      continue
    }

    if (message.role === "user") {
      shell = stored.some((part) => part.synthetic === true && part.text === SHELL)
      const typed = stored.filter((part) => part.type === "text" && !part.synthetic && part.text)
      const text = typed.map((part) => part.text).join("")

      const files = stored.flatMap(({ type, mime, url, filename }, n) =>
        type === "file" && mime !== undefined && url?.startsWith("data:")
          ? [T.file(`${ref}.${n}`, { mediaType: mime, url, filename })]
          : [],
      )

      if (text === "" && files.length === 0) continue
      transcript.user(ref, time, [...(text === "" ? [] : [{ type: "text" as const, text }]), ...files])
      const ids = typed.find((part) => part.metadata?.vibest?.ids !== undefined)?.metadata?.vibest?.ids

      if (ids !== undefined) transcript.given(text, ids)
      continue
    }

    if (message.summary === true) {
      transcript.add(ref, time, T.notice("compacted", "The conversation was compacted"))
      continue
    }

    for (const [n, block] of stored.entries()) {
      const part = `${ref}.${n}`

      if (block.type === "text") {
        if (block.text && !block.ignored) transcript.add(ref, time, { type: "text", text: block.text })
        continue
      }

      if (block.type === "reasoning") {
        if (block.text) transcript.add(ref, time, T.reasoning(part))
        continue
      }

      if (block.type !== "tool" || block.tool === undefined || block.state === undefined) continue

      const { tool: toolName, callID: toolCallId = part, state } = block
      const input = inputOf(toolName, state.input ?? {})
      const exitCode = Option.getOrUndefined(decodeExit(state.metadata))?.exit

      if (shell) transcript.ran(ref, time, toolName, T.field(input, ["command"]) ?? "")
      else transcript.call(ref, state.time?.start ?? time, { ref: part, toolCallId, toolName, input })

      if (state.status !== "completed" && state.status !== "error") continue

      transcript.resolve(shell ? ref : toolCallId, {
        at: state.time?.end,
        failed: state.status === "error",
        output: () => state.output ?? state.error ?? "",
        detail: state.metadata,
        exitCode,
        files: (state.attachments ?? []).map(({ mime, url, filename }) => ({ mediaType: mime, url, filename })),
      })

      if (state.status !== "completed") continue
      const file = T.field(input, ["file_path"])

      if (toolName === "write") {
        const content = T.field(input, ["content"])

        if (file !== undefined && content !== undefined) written.set(file, content)
      } else if (toolName === "edit" || toolName === "apply_patch") {
        for (const path of editedBy(state.metadata)) written.delete(path)
      }

      const plan = Option.getOrUndefined(decodePlan(state.metadata))?.plan

      if (toolName !== "plan_exit" || plan === undefined) continue
      const proposed = [...written].find(([path]) => path === plan || path.endsWith(`/${plan}`))?.[1]

      if (proposed !== undefined) transcript.add(ref, time, { type: "text", text: proposed })
    }
  }

  return transcript.messages
})

const version = Effect.fnUntraced(function* (conversation: string) {
  const sql = yield* SqlClient.SqlClient

  const [row] = yield* sql<{ readonly version: string | null }>`
    SELECT count(*) || ':' || max(time_updated) AS version FROM part WHERE session_id = ${conversation}`

  const [session] = yield* sql<{
    readonly revert: string | null
  }>`SELECT revert FROM session WHERE id = ${conversation}`

  const undone = Option.getOrUndefined(decodeRevert(session?.revert))

  return row?.version ? `${row.version}:${undone?.messageID ?? ""}` : undefined
})

export const kiloReader = (sqlite: SqliteFile.Interface): Harness.TranscriptReader => ({
  configDirEnv: "XDG_DATA_HOME",
  file: ({ userHome, configDir }) => Effect.succeed(`${configDir ?? `${userHome}/.local/share`}/kilo/kilo.db`),
  version: SqliteFile.versionIn(sqlite, version),
  open: SqliteFile.openStore(sqlite, { harness: "kilo", count: 64, before, after, read }),
})
