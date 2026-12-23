import type { Harness } from "@vibest/plugin/builtin"
import type { Search } from "@vibest/schema/search"
import { Text } from "@vibest/schema/text"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer, Predicate, Semaphore, Stream } from "effect"

import { unwrapped } from "../session/replies.ts"
import { type Found, type Place, type Said, SearchStore } from "./store.ts"

export * as SearchIndex from "./search-index.ts"

export interface Conversation extends Harness.TranscriptSource {
  readonly harness: string
}

export interface Interface {
  readonly known: (sessions: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>
  readonly read: (sessionId: string, conversation: Conversation | undefined) => Effect.Effect<void>
  readonly newest: (query: string, sessions: number) => Effect.Effect<ReadonlyArray<Found>>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SearchIndex") {}

export class Steps extends Context.Service<Steps, (harness: string) => Harness.TranscriptSteps | undefined>()(
  "@vibest/SearchSteps",
) {}

const ROOM = 200

const COMMAND_KEYS = ["command", "CommandLine"]

const saidIn = (part: T.Part): ReadonlyArray<string> => {
  switch (part.type) {
    case "text":
      return [unwrapped(part.text)]
    case "dynamic-tool":
      return [T.field(part.input, COMMAND_KEYS), part.state === "output-error" ? part.errorText : undefined].filter(
        Predicate.isNotUndefined,
      )
  }

  return []
}

const speakerOf = ({ role, parts }: T.Message): Search.Speaker => {
  if (role === "assistant") return "agent"
  const text = parts.find((part) => part.type === "text")?.text ?? ""

  return text.startsWith("<vibest-agent-message>") ? "session" : text.startsWith("<vibest-message>") ? "vibest" : "user"
}

const saidOf = (messages: ReadonlyArray<T.Message>, before: Said | undefined): ReadonlyArray<Said> => {
  let saidAt = before?.saidAt ?? 0

  return messages.map((message, n) => {
    const saidBy = speakerOf(message)
    const goesOn = n === 0 && saidBy === "agent" && before?.saidBy === "agent"
    saidAt = message.metadata.time ?? saidAt

    return {
      messageId: goesOn ? before.messageId : message.id,
      saidBy,
      saidAt,
      text: message.parts.flatMap(saidIn).join("\n"),
    }
  })
}

const startOf = (messageId: string, { harnessSessionId }: Conversation) =>
  messageId.startsWith(T.refAt(harnessSessionId, 0).slice(0, -1))
    ? Number.parseInt(messageId.slice(harnessSessionId.length + 1), 10)
    : undefined

const linesAround = (text: string, query: string) =>
  Text.around(text, Math.max(0, text.toLowerCase().indexOf(query.toLowerCase())), query.length, ROOM)

export const make = Effect.gen(function* () {
  const store = yield* SearchStore.Service
  const stepsOf = yield* Steps
  const reading = yield* Semaphore.make(1)

  const follow = Effect.fnUntraced(function* (
    sessionId: string,
    steps: Stream.Stream<ReadonlyArray<T.Message>>,
    known?: Place,
  ) {
    let started = yield* Clock.currentTimeMillis
    let before: Said | undefined
    let follows = false

    yield* Stream.runForEachWhile(steps, (messages) =>
      Effect.gen(function* () {
        if (!follows && known !== undefined && messages[0]?.id !== known.messageId) return false

        if (!follows) yield* store.drop(sessionId, known?.id ?? 0)
        follows = true
        const said = saidOf(messages, before)
        before = said.at(-1) ?? before
        yield* store.add(sessionId, said)
        yield* Effect.sleep((yield* Clock.currentTimeMillis) - started)
        started = yield* Clock.currentTimeMillis

        return true
      }),
    )

    return follows
  })

  return {
    known: Effect.fn("SearchIndex.known")(function* (sessions: ReadonlyArray<string>) {
      yield* store.keep(sessions)

      return yield* store.sessions
    }),

    read: Effect.fn("SearchIndex.read")(function* (sessionId: string, conversation: Conversation | undefined) {
      const steps = conversation && stepsOf(conversation.harness)

      if (conversation === undefined || steps === undefined) return yield* store.drop(sessionId, 0)
      const last = yield* store.last(sessionId)
      const from = last && startOf(last.messageId, conversation)

      if (from !== undefined && (yield* follow(sessionId, steps(conversation, from), last))) return

      if (!(yield* follow(sessionId, steps(conversation, 0)))) yield* store.drop(sessionId, 0)
    }, reading.withPermits(1)),

    newest: Effect.fn("SearchIndex.newest")(function* (query: string, sessions: number) {
      const found = yield* store.newest(query, sessions)

      return found.map((said) => ({ ...said, text: linesAround(said.text, query) }))
    }),
  } satisfies Interface
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.unbound(Service)
