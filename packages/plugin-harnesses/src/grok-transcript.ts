import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Option, Result, Schema } from "effect"
import { Base64, Hex } from "effect/encoding"
import { SqlClient } from "effect/sql"

import { type FileChange, hunksOf, patchOf, replacing } from "./patch.ts"
import { fieldsOf, type Fields } from "./protobuf.ts"
import { SqliteFile } from "./sqlite-file.ts"
import { type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const TURN = 1_000_000

const NEWEST_MANIFEST = 2

const BLOB = "agentKv:blob:"

const TURN_KEY = "agentHost:turns:"

const decoder = new TextDecoder()

const Manifest = Schema.Struct({
  manifestVersion: Schema.Number,
  latestRootBlobIdHex: Schema.optional(Schema.String),
})

const Root = Schema.Struct({
  turns: Schema.Tuple([Schema.Int, Schema.Int]),
  lastTurn: Schema.optional(Schema.String),
})

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(Manifest))

const decodeRoot = Schema.decodeUnknownOption(Schema.fromJsonString(Root))

const Pending = Schema.Struct({
  content: Schema.Array(
    Schema.Struct({
      type: Schema.String,
      text: Schema.optional(Schema.String),
      toolCallId: Schema.optional(Schema.String),
      toolName: Schema.optional(Schema.String),
      args: Schema.optional(Schema.Json),
    }),
  ),
  providerOptions: Schema.optional(
    Schema.Struct({ cursor: Schema.optional(Schema.Struct({ pendingToolCallStartedAtMs: Schema.Number })) }),
  ),
})

const decodePending = Schema.decodeUnknownOption(Schema.fromJsonString(Pending))

const RECORDED_AS = new Map([
  ["StrReplace", "Edit"],
  ["Write", "Edit"],
  ["TodoWrite", "UpdateTodos"],
])

interface Turn {
  readonly index: number
  readonly id: Uint8Array | undefined
}

interface Tool {
  readonly name: string
  readonly input: Readonly<Record<string, number>>
  readonly output: (success: Fields, stored: Stored, args: Fields) => string
  readonly detail?: (success: Fields) => Schema.Json
  readonly files?: (success: Fields, pictures: Pictures) => ReadonlyArray<T.Attached>
}

type Stored = (ids: ReadonlyArray<Uint8Array>) => ReadonlyArray<Uint8Array>

type Pictures = (
  mediaType: string,
  inline: ReadonlyArray<Uint8Array>,
  ids: ReadonlyArray<Uint8Array>,
) => ReadonlyArray<T.Attached>

const lines = (...texts: ReadonlyArray<string>) => texts.filter((text) => text !== "").join("\n")

const strings = (values: ReadonlyArray<Uint8Array>) => values.map((value) => decoder.decode(value)).join("\n")

const silent = () => ""

const deleted = (success: Fields) => {
  const path = success.text(1)

  return { path, patch: patchOf({ path, hunks: [replacing(success.text(4), "")] }) }
}

const TODO_STATES = ["pending", "pending", "in_progress", "completed", "cancelled"]

const todoList = (success: Fields) => ({
  todos: success
    .inners(1)
    .map((todo) => ({ content: todo.text(2), status: TODO_STATES[todo.number(3) ?? 0] ?? "pending" })),
})

const questionsIn = (args: Fields) =>
  args.inners(2).map((asked) => ({
    id: asked.text(1),
    question: asked.text(2),
    options: asked.inners(3).map((option) => ({ id: option.text(1), label: option.text(2) })),
  }))

const answers: Tool["output"] = (success, _stored, args) =>
  questionsIn(args)
    .map(({ id, question, options }) => {
      const answer = success.inners(1).find((each) => each.text(1) === id)
      const ids = answer?.bytes(2).map((chosen) => decoder.decode(chosen)) ?? []
      const labels = options.filter((option) => ids.includes(option.id)).map(({ label }) => label)
      const own = answer?.text(3) ?? ""

      return `"${question}"="${[...labels, ...(own === "" ? [] : [own])].join(", ")}"`
    })
    .join("\n")

const shellOutput = (interleaved: number) => (result: Fields) =>
  result.text(interleaved) || lines(result.text(5), result.text(6))

const grepOutput = (success: Fields) =>
  success
    .inners(4)
    .flatMap((workspace) => workspace.inners(2))
    .flatMap((result) => [
      ...result.inners(2).map((files) => strings(files.bytes(1))),
      ...result
        .inners(3)
        .flatMap((content) =>
          content
            .inners(1)
            .flatMap((file) =>
              file.inners(2).map((match) => `${file.text(1)}:${match.number(1) ?? 0}:${match.text(2)}`),
            ),
        ),
    ])
    .join("\n")

const folderLines = (folder: Fields): ReadonlyArray<string> => [
  ...folder
    .inners(2)
    .flatMap((inner) => [`${inner.text(1).split("/").at(-1)}/`, ...folderLines(inner).map((line) => `  ${line}`)]),
  ...folder.inners(3).map((file) => file.text(1)),
]

const PICTURES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
])

const pictureRead = (success: Fields, pictures: Pictures) => {
  const mediaType = PICTURES.get(success.text(7).split(".").at(-1)?.toLowerCase() ?? "")

  return mediaType === undefined ? [] : pictures(mediaType, success.bytes(6), success.bytes(9))
}

const SHELL = 1

const READ = 8

const MCP = 15

const ASK = 23

const NOTHING = fieldsOf(new Uint8Array())

const TOOLS = new Map<number, Tool>([
  [SHELL, { name: "Shell", input: { command: 1, working_directory: 2, description: 15 }, output: shellOutput(10) }],
  [3, { name: "Delete", input: { path: 1 }, output: silent, detail: deleted }],
  [4, { name: "Glob", input: { pattern: 2, path: 1 }, output: (success) => strings(success.bytes(3)) }],
  [5, { name: "Grep", input: { pattern: 1, path: 2, glob: 3 }, output: grepOutput }],
  [
    READ,
    {
      name: "Read",
      input: { path: 1 },
      output: (success, stored) => success.text(1) || strings(stored(success.bytes(10))),
      files: pictureRead,
    },
  ],
  [9, { name: "UpdateTodos", input: {}, output: silent, detail: todoList }],
  [10, { name: "ReadTodos", input: {}, output: silent, detail: todoList }],
  [
    12,
    {
      name: "Edit",
      input: { path: 1 },
      output: silent,
      detail: (success) => ({ path: success.text(1), patch: success.text(5) }),
    },
  ],
  [13, { name: "Ls", input: { path: 1 }, output: (success) => success.inners(1).flatMap(folderLines).join("\n") }],
  [
    MCP,
    {
      name: "Mcp",
      input: { server: 4, tool: 5 },
      output: (success) => lines(...success.inners(1).flatMap((item) => item.inners(1).map((text) => text.text(1)))),
    },
  ],
  [16, { name: "SemSearch", input: { query: 1 }, output: silent }],
  [17, { name: "CreatePlan", input: { name: 4, plan: 1 }, output: silent }],
  [
    18,
    {
      name: "WebSearch",
      input: { query: 1 },
      output: (success) =>
        success
          .inners(1)
          .map((page) => lines(page.text(1), page.text(2)))
          .join("\n\n"),
    },
  ],
  [19, { name: "Task", input: { description: 1, prompt: 2 }, output: silent }],
  [ASK, { name: "AskQuestion", input: { title: 1 }, output: answers }],
  [24, { name: "Fetch", input: { url: 1 }, output: (success) => success.text(2) }],
  [37, { name: "WebFetch", input: { url: 1 }, output: (success) => success.text(2) }],
  [1000, { name: "Execute", input: { code: 1 }, output: (success) => success.text(1) }],
])

const UNKNOWN: Tool = { name: "Tool", input: {}, output: silent }

const KINDS = {
  Shell: "command",
  Edit: "edit",
  Delete: "edit",
  Read: "read",
  Glob: "search",
  Grep: "search",
  Ls: "search",
  SemSearch: "search",
  WebSearch: "web",
  Fetch: "web",
  WebFetch: "web",
  Task: "agent",
} as const

const errorOf = (field: number, result: Fields) => {
  if (field === SHELL && result.inner(3) !== undefined) return "timed out"
  const failure = [2, 3, 4, 5, 6, 7].flatMap((other) => result.inners(other))[0]
  const texts = field === MCP ? [1] : [3, 2, 1]

  return (failure && texts.map((text) => failure.text(text)).find((text) => text !== "")) ?? "failed"
}

const resultOf = (field: number, tool: Tool, result: Fields, stored: Stored, args: Fields) => {
  const success = result.inner(1)
  const failed = field === SHELL ? result.inner(2) : undefined

  if (success !== undefined) return { output: tool.output(success, stored, args) }

  return { error: failed === undefined ? errorOf(field, result) : shellOutput(9)(failed) }
}

const exitCodeOf = (field: number, result: Fields) => {
  const ran = field === SHELL ? (result.inner(1) ?? result.inner(2)) : undefined

  return ran?.number(3)
}

const decodeChange = Schema.decodeUnknownOption(Schema.Struct({ path: Schema.String, patch: Schema.String }))

const grokEdits = ({ detail }: Step): ReadonlyArray<FileChange> =>
  Option.toArray(decodeChange(detail)).map(({ path, patch }) => ({ path, hunks: hunksOf(patch) }))

const imagesOf = (user: Fields) => user.inner(3)?.inners(1) ?? []

const keyOf = (blob: Uint8Array) => `${BLOB}${Hex.encode(blob)}`

const headerOf = (root: Uint8Array) =>
  decodeRoot(decoder.decode(root.subarray(4, 4 + new DataView(root.buffer, root.byteOffset).getUint32(0, true))))

const valuesOf = Effect.fnUntraced(function* (keys: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient

  const rows = yield* sql<{ readonly key: string; readonly value: Uint8Array }>`
    SELECT key, CAST(value AS BLOB) AS value FROM cursorDiskKV
    WHERE key IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`

  return new Map(rows.map((row) => [row.key, row.value]))
})

const sizesOf = Effect.fnUntraced(function* (keys: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient

  const rows = yield* sql<{ readonly key: string; readonly size: number }>`
    SELECT key, length(value) AS size FROM cursorDiskKV
    WHERE key IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`

  return new Map(rows.map((row) => [row.key, row.size]))
})

const NO_TURNS = { count: 0, pending: [], turnsIn: () => Effect.succeed([]) }

const listed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  const [entry] = yield* sql<{ readonly value: string }>`
    SELECT CAST(value AS TEXT) AS value FROM ItemTable WHERE key = 'agentHost:sessionManifest'`

  if (entry === undefined) return NO_TURNS
  const manifest = Option.getOrUndefined(decodeManifest(entry.value))

  if (manifest === undefined || manifest.manifestVersion > NEWEST_MANIFEST) return undefined
  const rootKey = `${BLOB}${manifest.latestRootBlobIdHex ?? ""}`

  if (rootKey === BLOB) return NO_TURNS
  const root = (yield* valuesOf([rootKey])).get(rootKey)

  if (root === undefined) return undefined

  if (manifest.manifestVersion === 1) {
    const ids = fieldsOf(root).bytes(8)

    return {
      count: ids.length,
      pending: fieldsOf(root).bytes(4),
      turnsIn: (first: number, end: number) =>
        Effect.succeed(ids.slice(first, end).map((id, n): Turn => ({ index: first + n, id }))),
    }
  }

  const header = Option.getOrUndefined(headerOf(root))

  if (header === undefined) return undefined
  const [start, end] = header.turns
  const last = header.lastTurn === undefined ? undefined : Result.getOrUndefined(Hex.decode(header.lastTurn))
  const keyed = (index: number) => `${TURN_KEY}${String(index).padStart(12, "0")}`

  return {
    count: last === undefined ? end : end + 1,
    pending: [],
    turnsIn: Effect.fnUntraced(function* (from: number, to: number) {
      const first = Math.max(start, from)
      const indexes = Array.from({ length: Math.max(0, Math.min(end, to) - first) }, (_, n) => first + n)
      const ids = yield* valuesOf(indexes.map(keyed))

      return [
        ...indexes.map((index): Turn => ({ index, id: ids.get(keyed(index)) })),
        ...(last === undefined || to <= end ? [] : [{ index: end, id: last }]),
      ]
    }),
  }
})

const before: SqliteFile.Store["before"] = (_, place, count) =>
  Effect.map(listed, (turns) => Math.max(0, Math.min(turns?.count ?? 0, Math.ceil(place / TURN)) - count) * TURN)

const after: SqliteFile.Store["after"] = (_, place, count) =>
  Effect.map(listed, (turns) => {
    const end = Math.floor(place / TURN) + count

    return end < (turns?.count ?? 0) ? end * TURN : undefined
  })

const read: SqliteFile.Store["read"] = Effect.fnUntraced(function* (conversation, from, to) {
  const transcript = transcriptBuilder({
    harness: "grok",
    kinds: KINDS,
    titleKeys: TITLE_KEYS,
    editsOf: grokEdits,
  })

  const blobsOf = (ids: ReadonlyArray<Uint8Array>) =>
    Effect.map(valuesOf(ids.map(keyOf)), (values) => (id: Uint8Array | undefined) => {
      const value = id === undefined ? undefined : values.get(keyOf(id))

      return value && fieldsOf(value)
    })

  const show = (ref: string, step: Fields, stored: Stored, pictures: Pictures) => {
    const said = step.inner(1)
    const thought = step.inner(3)
    const call = step.inner(2)

    if (said?.text(1)) transcript.add(ref, said.number(2), { type: "text", text: said.text(1) })

    if (thought?.text(1)) transcript.add(ref, thought.number(3), T.reasoning(ref, thought.text(1)))

    if (call === undefined) return
    const toolCallId = call.text(57) || ref
    const [field, tool] = [...TOOLS].find(([known]) => call.bytes(known).length > 0) ?? [0, UNKNOWN]
    const args = call.inner(field)?.inner(1) ?? NOTHING
    const result = call.inner(field)?.inner(2)

    const input = Object.fromEntries(
      Object.entries(tool.input).flatMap(([name, number]): ReadonlyArray<[string, string]> => {
        const value = args.text(number)

        return value ? [[name, value]] : []
      }),
    )

    const at = call.number(60)
    const toolName = field === MCP ? `mcp__${input.server ?? ""}__${input.tool ?? ""}` : tool.name
    const asked = field === ASK ? { ...input, questions: questionsIn(args) } : input
    transcript.call(ref, call.number(59), { ref, toolCallId, toolName, input: asked })

    if (result !== undefined) {
      const success = result.inner(1)

      transcript.resolve(toolCallId, resultOf(field, tool, result, stored, args), {
        at,
        detail: success && tool.detail?.(success),
        files: (success && tool.files?.(success, pictures)) ?? [],
        exitCode: exitCodeOf(field, result),
      })
    } else if (tool === UNKNOWN && at !== undefined) transcript.resolve(toolCallId, { output: "" }, { at })
  }

  const recorded = yield* listed

  if (recorded === undefined) return undefined
  const turns = yield* recorded.turnsIn(Math.floor(from / TURN), Math.ceil(to / TURN))
  const turnBlob = yield* blobsOf(turns.flatMap((turn) => turn.id ?? []))

  const wanted = turns.flatMap(({ index, id }) => {
    const turn = turnBlob(id)

    return turn === undefined ? [] : [{ at: index * TURN, said: turn.inner(1), ran: turn.inner(2) }]
  })

  const blob = yield* blobsOf(
    wanted.flatMap(({ said, ran }) =>
      [said, ran].flatMap((turn) => (turn ? [...turn.bytes(1), ...turn.bytes(2)] : [])),
    ),
  )

  const readOf = (step: Fields | undefined) => step?.inner(2)?.inner(READ)?.inner(2)?.inner(1)

  const users = wanted.flatMap(({ said }) => blob(said?.bytes(1)[0]) ?? [])
  const filesRead = wanted.flatMap(({ said }) => (said?.bytes(2) ?? []).flatMap((id) => readOf(blob(id)) ?? []))

  const texts = yield* valuesOf(
    [...users.flatMap((user) => user.bytes(18)), ...filesRead.flatMap((success) => success.bytes(10))].map(keyOf),
  )

  const sizes = yield* sizesOf(
    [
      ...users.flatMap((user) => imagesOf(user).flatMap((image) => image.bytes(1))),
      ...filesRead.flatMap((success) => success.bytes(9)),
    ].map(keyOf),
  )

  const stored: Stored = (ids) => ids.flatMap((id) => texts.get(keyOf(id)) ?? [])

  const pictures: Pictures = (mediaType, inline, ids) => [
    ...inline.map((bytes) => ({ mediaType, url: `data:${mediaType};base64,${Base64.encode(bytes)}` })),
    ...ids.map(keyOf).flatMap((url) => {
      const size = sizes.get(url)

      return size === undefined ? [] : [{ mediaType, url, size }]
    }),
  ]

  const pictureOf = (ref: string, image: Fields) => {
    const inline = [...image.bytes(8), ...(image.inner(9)?.bytes(2) ?? [])]
    const [picture] = pictures(image.text(7) || "image/png", inline, image.bytes(1))

    return picture === undefined
      ? T.notice("unsupported", "a Grok image")
      : T.file(ref, { ...picture, filename: image.text(3) || undefined })
  }

  const running = (from: number, { content, providerOptions }: typeof Pending.Type) => {
    const time = providerOptions?.cursor?.pendingToolCallStartedAtMs

    content.forEach(({ type, text, toolCallId, toolName, args = {} }, n) => {
      const ref = T.refAt(conversation, from + n)

      if (type === "text" && text) transcript.add(ref, time, { type: "text", text })

      if (type === "reasoning" && text) transcript.add(ref, time, T.reasoning(ref, text))

      if (type === "tool-call" && toolCallId !== undefined && toolName !== undefined)
        transcript.call(ref, time, { ref, toolCallId, toolName: RECORDED_AS.get(toolName) ?? toolName, input: args })
    })
  }

  for (const { at, said, ran } of wanted) {
    const ref = T.refAt(conversation, at)
    const user = blob(said?.bytes(1)[0])
    const command = blob(ran?.bytes(1)[0])

    if (command !== undefined && at >= from) {
      const output = blob(ran?.bytes(2)[0])
      transcript.ran(ref, undefined, "Shell", command.text(1))

      if (output !== undefined)
        transcript.resolve(
          ref,
          { output: lines(output.text(1), output.text(2)) },
          {
            at: undefined,
            exitCode: output.number(3),
          },
        )
    }

    if (user !== undefined && user.number(5) !== 1 && at >= from) {
      const text = user.text(1) || strings(stored(user.bytes(18)))

      transcript.user(ref, user.number(25), [
        { type: "text", text },
        ...imagesOf(user).map((image, n) => pictureOf(`${ref}.${n + 1}`, image)),
      ])
    }

    const compactions = new Set(said?.numbers(1001))
    const steps = [...(said?.bytes(2) ?? []), undefined]

    steps.forEach((id, n) => {
      const stepAt = at + 1 + n

      if (stepAt < from) return
      const step = blob(id)

      if (compactions.has(n))
        transcript.add(
          T.refAt(conversation, stepAt),
          undefined,
          T.notice("compacted", "The conversation was compacted"),
        )

      if (step !== undefined) show(T.refAt(conversation, stepAt), step, stored, pictures)
    })
  }

  const last = wanted.at(-1)

  if (last !== undefined && to === SqliteFile.END)
    for (const pending of recorded.pending.flatMap((json) => Option.toArray(decodePending(decoder.decode(json)))))
      running(last.at + 1 + (last.said?.bytes(2).length ?? 0), pending)

  return transcript.messages
})

export const grokReader = (sqlite: SqliteFile.Interface): Harness.TranscriptReader => ({
  configDirEnv: "GROK_HOME",
  file: ({ userHome, configDir, harnessSessionId }) =>
    Effect.succeed(`${configDir ?? `${userHome}/.grok`}/agent-host/sessions/${harnessSessionId}/session.sqlite`),
  open: SqliteFile.openStore(sqlite, { harness: "grok", count: 8, before, after, read }),
  attachment: (file, url) =>
    valuesOf([url]).pipe(
      Effect.map((values) => values.get(url)),
      Effect.provide(sqlite(file)),
      Effect.orElseSucceed(() => undefined),
    ),
})
