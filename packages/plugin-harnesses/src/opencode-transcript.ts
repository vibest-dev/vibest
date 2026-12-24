import { Transcript as T } from "@vibest/schema/transcript"
import { Config, Effect, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

import { creating, type FileChange, overwriting } from "./patch.ts"
import type { SqliteFile } from "./sqlite-file.ts"
import { type Step, transcriptBuilder, writtenTodos } from "./transcript.ts"

const Failure = Schema.Struct({ message: Schema.String })

const Time = Schema.Struct({ created: Schema.Number, completed: Schema.optional(Schema.Number) })

const Output = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  uri: Schema.optional(Schema.String),
  mime: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
})

const Attachment = Schema.Struct({ data: Schema.String, mime: Schema.String, name: Schema.optional(Schema.String) })

const State = Schema.Struct({
  status: Schema.String,
  input: Schema.optional(Schema.Json),
  content: Schema.optional(Schema.Array(Output)),
  metadata: Schema.optional(Schema.Json),
  error: Schema.optional(Failure),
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
  files: Schema.optional(Schema.Array(Attachment)),
  time: Schema.optional(Time),
  name: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  exit: Schema.optional(Schema.NullOr(Schema.Number)),
  output: Schema.optional(Schema.Struct({ output: Schema.String })),
  content: Schema.optional(Schema.Array(Block)),
  error: Schema.optional(Failure),
})

interface MessageRow {
  readonly id: string
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data: string
}

interface PartRow {
  readonly message: string
  readonly data: string
}

const decodeData = Schema.decodeUnknownOption(Schema.fromJsonString(Data))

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
  Schema.Struct({ files: Schema.Array(Schema.Struct({ file: Schema.String, patch: Schema.String })) }),
)

const opencodeEdits = ({ toolName, input, detail, output }: Step): ReadonlyArray<FileChange> => {
  const changes = Option.getOrUndefined(decodeChanges(detail))

  if (changes !== undefined) return changes.files.map(({ file, patch }) => ({ path: file, patch }))
  const path = T.field(input, ["path"])

  if (toolName !== "write" || path === undefined) return []
  const content = T.field(input, ["content"]) ?? ""

  return [output.startsWith("Created ") ? creating(path, content) : overwriting(path, content)]
}

const decodeExit = Schema.decodeUnknownOption(Schema.Struct({ exit: Schema.Int }))

const outputOf = (state: typeof State.Type) => (state.content ?? []).flatMap((block) => block.text ?? []).join("\n")

const filesOf = (state: typeof State.Type) =>
  (state.content ?? []).flatMap(({ uri, mime, name }) =>
    uri === undefined || mime === undefined ? [] : [{ mediaType: mime, url: uri, filename: name }],
  )

const read = Effect.fnUntraced(function* (conversation: string, from: number) {
  const sql = yield* SqlClient.SqlClient
  const session = `ses_${conversation}`

  const rows = yield* sql<MessageRow>`
    SELECT id, type, seq, time_created AS time, data FROM session_message
    WHERE session_id = ${session} AND seq >= ${from} ORDER BY seq`

  const parts = yield* sql<PartRow>`
    SELECT part.message_id AS message, json_set(part.data, '$.type', part.type) AS data
    FROM session_part part JOIN session_message message ON message.id = part.message_id
    WHERE message.session_id = ${session} AND message.seq >= ${from} ORDER BY part.ordinal`

  const partsOf = Map.groupBy(parts, (part) => part.message)

  const transcript = transcriptBuilder({
    harness: "opencode",
    kinds: KINDS,
    edits: opencodeEdits,
    todos: ({ toolName, input }) => (toolName === "todowrite" ? writtenTodos(input) : undefined),
  })

  const add = (ref: string, time: number, block: Block, n: number) => {
    const part = `${ref}.${n}`

    if (block.type === "text")
      return block.text ? transcript.add(ref, time, { type: "text", text: block.text }) : undefined

    if (block.type === "reasoning")
      return block.text ? transcript.add(ref, time, T.reasoning(part, block.text)) : undefined

    if (block.type !== "tool" || block.name === undefined || block.state === undefined)
      return transcript.add(ref, time, T.notice("unsupported", `an OpenCode ${block.type} block`))

    const { id: toolCallId = part, name: toolName, state } = block
    const end = { at: block.time?.completed, detail: state.metadata }
    transcript.call(ref, block.time?.created ?? time, { ref: part, toolCallId, toolName, input: state.input ?? {} })

    if (state.status === "completed")
      transcript.resolve(
        toolCallId,
        { output: outputOf(state) },
        { ...end, files: filesOf(state), exitCode: Option.getOrUndefined(decodeExit(state.metadata))?.exit },
      )

    if (state.status === "error") transcript.resolve(toolCallId, { error: state.error?.message ?? "" }, end)
  }

  for (const row of rows) {
    const { time } = row
    const ref = T.refAt(conversation, row.seq)
    const data = Option.getOrUndefined(decodeData(row.data))

    if (data === undefined) {
      transcript.add(ref, time, T.notice("unsupported", `an OpenCode ${row.type} entry vibest cannot read`))
      continue
    }

    switch (row.type) {
      case "user":
        transcript.user(ref, time, [
          { type: "text", text: data.text ?? "" },
          ...(data.files ?? []).map((file, n) =>
            T.file(`${ref}.${n + 1}`, file.mime, `data:${file.mime};base64,${file.data}`, file.name),
          ),
        ])
        break
      case "skill":
        transcript.user(ref, time, [{ type: "text", text: `/${data.name ?? ""}` }])
        break
      case "shell": {
        const output = data.output?.output ?? ""
        const exitCode = data.exit ?? undefined
        transcript.ran(ref, time, "shell", data.command ?? "")

        if (data.status !== "running")
          transcript.resolve(ref, exitCode === undefined ? { error: output } : { output }, {
            at: data.time?.completed,
            exitCode,
          })

        break
      }

      case "assistant": {
        const stored = (partsOf.get(row.id) ?? []).map((part) =>
          Option.getOrElse(decodeBlock(part.data), () => UNREADABLE),
        )

        ;[...stored, ...(data.content ?? [])].forEach((block, n) => add(ref, time, block, n))

        if (data.error !== undefined) transcript.add(ref, time, { type: "text", text: data.error.message })

        break
      }

      case "compaction":
        if (data.status === "completed")
          transcript.add(ref, time, T.notice("compacted", "The conversation was compacted"))
    }
  }

  return transcript.messages
})

const changed = Effect.fnUntraced(function* (conversation: string) {
  const sql = yield* SqlClient.SqlClient
  const session = `ses_${conversation}`

  const [row] = yield* sql<{ readonly at: number; readonly last: number | null }>`
    SELECT time_updated AS at, (SELECT max(seq) FROM session_message WHERE session_id = ${session}) AS last
    FROM session_v2 WHERE id = ${session}`

  return row && `${row.at} ${row.last}`
})

export const opencodeStore: SqliteFile.Store = {
  harness: "opencode",
  file: ({ userHome }) =>
    Config.String("XDG_DATA_HOME").pipe(
      Config.withDefault(`${userHome}/.local/share`),
      Effect.map((data) => `${data}/opencode/opencode.db`),
    ),
  changed,
  read,
}
