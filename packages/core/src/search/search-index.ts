import { type Harness, paced } from "@vibest/plugin/builtin"
import type { Search } from "@vibest/schema/search"
import { InboxRow } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Predicate, Schema, Struct } from "effect"

import { askedIn } from "../session/system-prompt.ts"
import { inTurns, lastTurnStart, withSenders } from "../session/transcript-turns.ts"
import { type Found, type Said, SearchStore } from "./store.ts"

export * as SearchIndex from "./search-index.ts"

export const Conversation = Schema.Struct({
  harness: Schema.String,
  userHome: Schema.String,
  directory: Schema.String,
  harnessSessionId: Schema.String,
})

export type Conversation = typeof Conversation.Type

export const Turns = Schema.Struct({
  since: Schema.Number,
  executions: Schema.Array(Schema.Struct(Struct.omit(T.Turn.fields, ["files", "commands"]))),
  handed: Schema.Array(
    Schema.Tuple([Schema.Int, Schema.Array(Schema.Struct({ ...InboxRow.fields, handoff: Schema.Boolean }))]),
  ),
})

export type Turns = typeof Turns.Type

export type NeedsTurnsSince = number | undefined

export const Current = Schema.Struct({ sessionId: Schema.String, conversation: Schema.UndefinedOr(Conversation) })

export type Current = typeof Current.Type

export const Copy = Schema.Literals(["same", "behind", "gone"])

export type Copy = typeof Copy.Type

export interface Interface {
  readonly known: (sessions: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>
  readonly read: (current: Current, turns?: Turns) => Effect.Effect<NeedsTurnsSince>
  readonly copies: (sessions: ReadonlyArray<Current>) => Effect.Effect<ReadonlyArray<Copy>>
  readonly newest: (
    query: string,
    sessions: number,
    among?: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<Found>>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SearchIndex") {}

export class Records extends Context.Service<Records, (harness: string) => Harness.TranscriptRecord | undefined>()(
  "@vibest/SearchRecords",
) {}

const ROOM = 200

const COMMAND_KEYS = ["command", "CommandLine"]

const saidIn = (part: T.Part): ReadonlyArray<string> => {
  switch (part.type) {
    case "text":
      return [askedIn(part.text)]
    case "dynamic-tool":
      return [T.field(part.input, COMMAND_KEYS), part.state === "output-error" ? part.errorText : undefined].filter(
        Predicate.isNotUndefined,
      )
  }

  return []
}

const speakerOf = ({ role, metadata: { sender } }: T.Message): Search.Speaker => {
  if (role === "assistant") return "agent"

  switch (sender?.type) {
    case "session":
    case "unresolved":
      return "session"
    case "vibest":
    case "plugin":
      return "vibest"
  }

  return "user"
}

const saidOf = (messages: ReadonlyArray<T.Message>, handed: Turns["handed"]): ReadonlyArray<Said> => {
  const copied = new Set(handed.flatMap(([, rows]) => rows.filter((row) => row.handoff).map((row) => row.id)))
  let saidAt = 0

  return withSenders(messages, new Map(handed)).map((message) => {
    const { time = saidAt, messageId } = message.metadata
    saidAt = time

    return {
      messageId: message.id,
      saidBy: speakerOf(message),
      saidAt,
      text: messageId !== undefined && copied.has(messageId) ? "" : message.parts.flatMap(saidIn).join("\n"),
    }
  })
}

const firstTime = (messages: ReadonlyArray<T.Message>) =>
  messages.find(({ metadata }) => metadata.time !== undefined)?.metadata.time ?? 0

const placeOf = (messageId: string, { harnessSessionId }: Conversation) =>
  Number.parseInt(messageId.slice(harnessSessionId.length + 1), 10)

const linesAround = (text: string, query: string) =>
  Text.around(text, Math.max(0, text.toLowerCase().indexOf(query.toLowerCase())), query.length, ROOM)

export const make = Effect.gen(function* () {
  const store = yield* SearchStore.Service
  const recordOf = yield* Records

  const recordNow = Effect.fnUntraced(function* (conversation: Conversation | undefined) {
    const record = conversation && recordOf(conversation.harness)
    const stamp = conversation && (yield* record?.stamp(conversation) ?? Effect.undefined)

    return conversation === undefined || record === undefined || stamp === undefined
      ? undefined
      : { record, conversation, stamp: `${conversation.harnessSessionId} ${stamp}` }
  })

  const copyOf = Effect.fnUntraced(function* (sessionId: string, now: Effect.Success<ReturnType<typeof recordNow>>) {
    const read = yield* store.readOf(sessionId)

    return read === undefined || !now || !read.stamp.startsWith(`${now.conversation.harnessSessionId} `)
      ? { copy: "gone" as const, read: undefined }
      : { copy: read.stamp === now.stamp ? ("same" as const) : ("behind" as const), read }
  })

  return {
    known: Effect.fn("SearchIndex.known")(function* (sessions: ReadonlyArray<string>) {
      yield* store.keep(sessions)

      return yield* store.readSessions
    }),

    read: Effect.fn("SearchIndex.read")(function* ({ sessionId, conversation: current }: Current, turns?: Turns) {
      const now = yield* recordNow(current)

      if (now === undefined) {
        yield* store.forget(sessionId)

        return undefined
      }

      const { record, conversation, stamp } = now
      const { copy, read } = yield* copyOf(sessionId, now)

      if (copy === "same") return undefined

      if (turns === undefined) return read?.turnAt ?? 0
      const before = turns.since === 0 ? undefined : read
      const messages = yield* record.said(conversation, before ? placeOf(before.turn, conversation) : 0)

      if (before && (messages[0]?.id !== before.turn || firstTime(messages) !== before.turnAt)) return 0

      yield* paced(
        Effect.suspend(() => {
          const placed = inTurns(messages, turns.executions)
          const turn = lastTurnStart(placed)

          return store.write(sessionId, before?.turn, saidOf(placed, turns.handed), {
            stamp,
            turn: turn?.id ?? "",
            turnAt: turn === undefined ? 0 : firstTime(placed.slice(placed.indexOf(turn))),
          })
        }),
      )

      return undefined
    }),

    copies: Effect.fn("SearchIndex.copies")((sessions: ReadonlyArray<Current>) =>
      Effect.forEach(
        sessions,
        ({ sessionId, conversation }) =>
          Effect.flatMap(recordNow(conversation), (now) => Effect.map(copyOf(sessionId, now), ({ copy }) => copy)),
        { concurrency: "unbounded" },
      ),
    ),

    newest: Effect.fn("SearchIndex.newest")(function* (query: string, sessions: number, among?: ReadonlyArray<string>) {
      const found = yield* store.newest(query, sessions, among)

      return found.map((said) => ({ ...said, text: linesAround(said.text, query) }))
    }),
  } satisfies Interface
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.unbound(Service)
