import type { Harness } from "@vibest/plugin/builtin"
import { HarnessTools } from "@vibest/schema/harness-tools"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Option, Predicate, Result, Schema } from "effect"
import { Base64, Hex } from "effect/encoding"
import { SqlClient } from "effect/sql"

import { countsIn, countsOf, replacing } from "./patch.ts"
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
      result: Schema.optional(Schema.Json),
    }),
  ),
  providerOptions: Schema.optional(
    Schema.Struct({
      cursor: Schema.optional(
        Schema.Struct({
          pendingToolCallStartedAtMs: Schema.optional(Schema.Number),
          requestId: Schema.optional(Schema.String),
          highLevelToolCallResult: Schema.optional(
            Schema.Struct({ isError: Schema.Boolean, outputDigest: Schema.optional(Schema.Json) }),
          ),
        }),
      ),
    }),
  ),
})

const decodePending = Schema.decodeUnknownOption(Schema.fromJsonString(Pending))

const decodeQuestions = Schema.decodeUnknownOption(HarnessTools.TOOLS.grok.AskQuestion.input)

const decodeAnswers = Schema.decodeUnknownOption(
  Schema.Struct({
    success: Schema.Struct({
      answers: Schema.Array(
        Schema.Struct({
          questionId: Schema.String,
          selectedOptionIds: Schema.Array(Schema.String),
          freeformText: Schema.optional(Schema.String),
        }),
      ),
    }),
  }),
)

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
  readonly given?: (args: Fields) => Schema.JsonObject
  readonly output?: (success: Fields) => string
  readonly detail?: (success: Fields, args: Fields) => Schema.Json
  readonly files?: (success: Fields, pictures: Pictures) => ReadonlyArray<T.Attached>
}

type Pictures = (
  mediaType: string,
  inline: ReadonlyArray<Uint8Array>,
  ids: ReadonlyArray<Uint8Array>,
) => ReadonlyArray<T.Attached>

const edited = (success: Fields) => ({ path: success.text(1), ...countsIn(success.text(5)) })

const deleted = (success: Fields) => ({ path: success.text(1), ...countsOf([replacing(success.text(4), "")]) })

const TODO_STATES = ["pending", "pending", "in_progress", "completed", "cancelled"]

const statusOf = (todo: Fields) => TODO_STATES[todo.number(3) ?? 0] ?? "pending"

const todoList = (success: Fields) => ({
  todos: success.inners(1).map((todo) => ({ content: todo.text(2), status: statusOf(todo) })),
})

const todosGiven = (args: Fields) => ({
  todos: args.inners(1).map((todo) => {
    const content = todo.text(2)

    return { id: todo.text(1), ...(content !== "" && { content }), status: statusOf(todo) }
  }),
})

const questionsIn = (args: Fields) =>
  args.inners(2).map((asked) => ({
    id: asked.text(1),
    prompt: asked.text(2),
    options: asked.inners(3).map((option) => ({ id: option.text(1), label: option.text(2) })),
  }))

const questionsGiven = (args: Fields) => ({ questions: questionsIn(args) })

const answered = (
  {
    prompt,
    options,
  }: { readonly prompt: string; readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }> },
  ids: ReadonlyArray<string>,
  freeformText: string,
) => ({
  question: prompt,
  chosen: options.filter((option) => ids.includes(option.id)).map(({ label }) => label),
  ...(freeformText !== "" && { freeformText }),
})

const answers = (success: Fields, args: Fields) => ({
  answers: questionsIn(args).map((asked) => {
    const answer = success.inners(1).find((each) => each.text(1) === asked.id)
    const ids = answer?.bytes(2).map((chosen) => decoder.decode(chosen)) ?? []

    return answered(asked, ids, answer?.text(3) ?? "")
  }),
})

const printed = (success: Fields) => success.text(10) || success.text(5)

const pictureRead = (success: Fields, pictures: Pictures) => {
  const mediaType = T.mediaTypeOf(success.text(7))

  return mediaType.startsWith("image/") ? pictures(mediaType, success.bytes(6), success.bytes(9)) : []
}

const SHELL = 1

const READ = 8

const MCP = 15

const NOTHING = fieldsOf(new Uint8Array())

const TOOLS = new Map<number, Tool>([
  [SHELL, { name: "Shell", input: { command: 1, description: 15 }, output: printed }],
  [3, { name: "Delete", input: { path: 1 }, detail: deleted }],
  [4, { name: "Glob", input: { pattern: 2, path: 1 } }],
  [5, { name: "Grep", input: { pattern: 1, path: 2 } }],
  [READ, { name: "Read", input: { path: 1 }, files: pictureRead }],
  [9, { name: "UpdateTodos", input: {}, given: todosGiven, detail: todoList }],
  [10, { name: "ReadTodos", input: {}, detail: todoList }],
  [12, { name: "Edit", input: { path: 1 }, detail: edited }],
  [13, { name: "Ls", input: { path: 1 } }],
  [MCP, { name: "Mcp", input: { server: 4, tool: 5 } }],
  [16, { name: "SemSearch", input: { query: 1 } }],
  [17, { name: "CreatePlan", input: { name: 4, plan: 1 } }],
  [18, { name: "WebSearch", input: { query: 1 } }],
  [19, { name: "Task", input: { description: 1, prompt: 2 } }],
  [23, { name: "AskQuestion", input: { title: 1 }, given: questionsGiven, detail: answers }],
  [24, { name: "Fetch", input: { url: 1 } }],
  [37, { name: "WebFetch", input: { url: 1 } }],
  [1000, { name: "Execute", input: {} }],
])

const UNKNOWN: Tool = { name: "Tool", input: {} }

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

const exitCodeOf = (field: number, result: Fields) => {
  const ran = field === SHELL ? (result.inner(1) ?? result.inner(2)) : undefined

  return ran?.number(3)
}

const decodeCounts = Schema.decodeUnknownOption(
  Schema.Struct({ path: Schema.String, added: Schema.Int, removed: Schema.Int }),
)

const grokEdits = ({ detail }: Step): ReadonlyArray<T.FileCounts> => Option.toArray(decodeCounts(detail))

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

const questionsAtRoot = Effect.fnUntraced(function* (ids: ReadonlyArray<Uint8Array>) {
  const values = yield* valuesOf(ids.map(keyOf))
  const messages = ids.flatMap((id) => Option.toArray(decodePending(decoder.decode(values.get(keyOf(id))))))
  const asked = new Map<string, { readonly request: string | undefined; readonly input: Schema.Json }>()
  let request: string | undefined

  return messages.flatMap(({ content, providerOptions }) => {
    request = providerOptions?.cursor?.requestId ?? request

    return content.flatMap(({ type, toolCallId, toolName, args, result }) => {
      if (toolName !== "AskQuestion" || toolCallId === undefined) return []

      if (type === "tool-call") asked.set(toolCallId, { request, input: args ?? {} })
      const call = asked.get(toolCallId)
      const ended = providerOptions?.cursor?.highLevelToolCallResult

      if (type !== "tool-result" || call === undefined) return []

      return [{ ...call, toolCallId, result, failed: ended?.isError === true, digest: ended?.outputDigest }]
    })
  })
})

const answersAtRoot = (input: Schema.Json, digest: Schema.Json | undefined) => {
  const given = Option.getOrUndefined(decodeQuestions(input))
  const got = Option.getOrUndefined(decodeAnswers(digest))

  if (given === undefined || got === undefined) return undefined

  return {
    answers: given.questions.map((asked) => {
      const answer = got.success.answers.find((each) => each.questionId === asked.id)

      return answered(asked, answer?.selectedOptionIds ?? [], answer?.freeformText ?? "")
    }),
  }
}

const NO_TURNS = { count: 0, pending: [], questions: [], turnsIn: () => Effect.succeed([]) }

const version = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient

  const [entry] = yield* sql<{ readonly root: string | null }>`
    SELECT CAST(value AS TEXT) ->> 'latestRootBlobIdHex' AS root FROM ItemTable
    WHERE key = 'agentHost:sessionManifest'`

  return entry?.root ?? undefined
})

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
      questions: fieldsOf(root).bytes(1),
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
    questions: [],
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

  const show = (ref: string, step: Fields, pictures: Pictures) => {
    const said = step.inner(1)
    const thought = step.inner(3)
    const call = step.inner(2)

    if (said?.text(1)) transcript.add(ref, said.number(2), { type: "text", text: said.text(1) })

    if (thought?.text(1)) transcript.add(ref, thought.number(3), T.reasoning(ref))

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
    transcript.call(ref, call.number(59), { ref, toolCallId, toolName, input: { ...input, ...tool.given?.(args) } })

    if (result !== undefined) {
      const success = result.inner(1)

      transcript.resolve(toolCallId, {
        at,
        failed: success === undefined,
        output: () => (success && tool.output?.(success)) ?? "",
        detail: success && tool.detail?.(success, args),
        files: (success && tool.files?.(success, pictures)) ?? [],
        exitCode: exitCodeOf(field, result),
      })
    } else if (tool === UNKNOWN && at !== undefined) transcript.resolve(toolCallId, { at, output: () => "" })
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

  const texts = yield* valuesOf(users.flatMap((user) => user.bytes(18)).map(keyOf))

  const sizes = yield* sizesOf(
    [
      ...users.flatMap((user) => imagesOf(user).flatMap((image) => image.bytes(1))),
      ...filesRead.flatMap((success) => success.bytes(9)),
    ].map(keyOf),
  )

  const textOf = (user: Fields) =>
    user.text(1) ||
    user
      .bytes(18)
      .map((id) => decoder.decode(texts.get(keyOf(id))))
      .join("\n")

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

      if (type === "reasoning" && text) transcript.add(ref, time, T.reasoning(ref))

      if (type === "tool-call" && toolCallId !== undefined && toolName !== undefined)
        transcript.call(ref, time, { ref, toolCallId, toolName: RECORDED_AS.get(toolName) ?? toolName, input: args })
    })
  }

  const questions = yield* questionsAtRoot(recorded.questions)
  let next = 0

  for (const { at, said, ran } of wanted) {
    const ref = T.refAt(conversation, at)
    const user = blob(said?.bytes(1)[0])
    const command = blob(ran?.bytes(1)[0])

    if (command !== undefined && at >= from) {
      const output = blob(ran?.bytes(2)[0])
      transcript.ran(ref, undefined, "Shell", command.text(1))

      if (output !== undefined)
        transcript.resolve(ref, { at: undefined, output: () => output.text(1), exitCode: output.number(3) })
    }

    if (user !== undefined && user.number(5) !== 1 && at >= from) {
      transcript.user(ref, user.number(25), [
        { type: "text", text: textOf(user) },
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

      if (step !== undefined) show(T.refAt(conversation, stepAt), step, pictures)
    })

    const stepped = new Set(steps.map((id) => blob(id)?.inner(2)?.text(57)))
    const request = said?.text(3)
    const aside = questions.filter((asked) => asked.request === request && !stepped.has(asked.toolCallId))
    next = at + steps.length + aside.length

    aside.forEach(({ toolCallId, input, result, failed, digest }, n) => {
      const stepAt = at + steps.length + n

      if (stepAt < from) return
      const ref = T.refAt(conversation, stepAt)
      transcript.call(ref, undefined, { ref, toolCallId, toolName: "AskQuestion", input })
      transcript.resolve(toolCallId, {
        at: undefined,
        failed,
        output: () => (Predicate.isString(result) ? result : ""),
        detail: answersAtRoot(input, digest) ?? result,
      })
    })
  }

  if (next !== 0 && to === SqliteFile.END)
    for (const pending of recorded.pending.flatMap((json) => Option.toArray(decodePending(decoder.decode(json)))))
      running(next, pending)

  return transcript.messages
})

export const grokReader = (sqlite: SqliteFile.Interface): Harness.TranscriptReader => ({
  configDirEnv: "GROK_HOME",
  file: ({ userHome, configDir, harnessSessionId }) =>
    Effect.succeed(`${configDir ?? `${userHome}/.grok`}/agent-host/sessions/${harnessSessionId}/session.sqlite`),
  version: SqliteFile.versionIn(sqlite, version),
  open: SqliteFile.openStore(sqlite, { harness: "grok", count: 8, before, after, read }),
  attachment: (file, url) =>
    valuesOf([url]).pipe(
      Effect.map((values) => values.get(url)),
      Effect.provide(sqlite(file)),
      Effect.orElseSucceed(() => undefined),
    ),
})
