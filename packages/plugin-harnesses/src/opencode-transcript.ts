import { Transcript as T } from "@vibest/schema/transcript"
import { Config, Effect, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

import type { SqliteFile } from "./sqlite-file.ts"
import { commandParts, transcriptBuilder, type EditOf } from "./transcript.ts"

const Failure = Schema.Struct({ message: Schema.String })

const State = Schema.Struct({
  status: Schema.String,
  input: Schema.optional(Schema.Json),
  content: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) }))),
  metadata: Schema.optional(Schema.Json),
  error: Schema.optional(Failure),
})

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  state: Schema.optional(State),
})

type Block = typeof Block.Type

const Data = Schema.Struct({
  text: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Array(Schema.Json)),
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

interface PartRow {
  readonly message: string
  readonly data: string
}

const decodeData = Schema.decodeUnknownOption(Schema.fromJsonString(Data))

const decodeBlock = Schema.decodeUnknownOption(Schema.fromJsonString(Block))

const UNREADABLE: Block = { type: "unreadable" }

const TITLE_KEYS = ["description", "command", "path", "pattern", "query", "url", "name"]

const Diff = Schema.Struct({ file: Schema.String, additions: Schema.Int, deletions: Schema.Int })

const decodeDiffs = Schema.decodeUnknownOption(Schema.Struct({ files: Schema.Array(Diff) }))

const EDIT_TOOLS = new Set(["edit", "patch"])

const opencodeEdits: EditOf = (toolName, input, detail) => {
  const path = T.field(input, ["path"])

  if (toolName === "write" && path !== undefined)
    return [{ path, added: T.lineCount(T.field(input, ["content"]) ?? ""), removed: 0 }]

  if (!EDIT_TOOLS.has(toolName)) return []

  return Option.match(decodeDiffs(detail), {
    onNone: () => [],
    onSome: ({ files }) => files.map((diff) => ({ path: diff.file, added: diff.additions, removed: diff.deletions })),
  })
}

const outputOf = (state: typeof State.Type) => (state.content ?? []).flatMap((block) => block.text ?? []).join("\n")

const shellResult = (data: Data) => {
  if (data.status === "running") return undefined
  const output = data.output?.output ?? ""

  return data.exit === 0 ? { output } : { error: output }
}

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
  const transcript = transcriptBuilder("opencode", opencodeEdits)

  const add = (ref: string, time: number, block: Block, n: number) => {
    const part = `${ref}.${n}`

    if (block.type === "text")
      return block.text ? transcript.add(ref, time, { type: "text", text: block.text }) : undefined

    if (block.type === "reasoning")
      return block.text ? transcript.add(ref, time, T.reasoning(part, block.text)) : undefined

    if (block.type !== "tool" || block.name === undefined || block.state === undefined)
      return transcript.add(ref, time, T.notice("unsupported", `an OpenCode ${block.type} block`))

    const { id: toolCallId = part, name: toolName, state } = block
    const input = state.input ?? {}
    transcript.add(
      ref,
      time,
      T.toolCall({ ref: part, toolCallId, toolName, title: T.titleOf(input, TITLE_KEYS), input }),
    )

    if (state.status === "completed") transcript.resolve(toolCallId, { output: outputOf(state) }, state.metadata)

    if (state.status === "error") transcript.resolve(toolCallId, { error: state.error?.message ?? "" })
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
          ...(data.files ?? []).map(() => T.notice("unsupported", "an OpenCode attachment")),
        ])
        break
      case "skill":
        transcript.user(ref, time, [{ type: "text", text: `/${data.name ?? ""}` }])
        break
      case "shell":
        transcript.user(ref, time, commandParts(ref, "shell", data.command ?? "", shellResult(data)))
        break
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

export const opencodeStore: SqliteFile.Store = {
  harness: "opencode",
  file: ({ userHome }) =>
    Config.String("XDG_DATA_HOME").pipe(
      Config.withDefault(`${userHome}/.local/share`),
      Effect.map((data) => `${data}/opencode/opencode.db`),
    ),
  read,
}
