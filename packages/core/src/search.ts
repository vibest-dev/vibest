import { SessionId } from "@vibest/schema/id"
import type { Search as SearchSchema } from "@vibest/schema/search"
import { SessionEvent } from "@vibest/schema/session-event"
import { Text } from "@vibest/schema/text"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Predicate, Ref, Semaphore } from "effect"

import { Bus } from "./bus.ts"
import { Identity } from "./identity.ts"
import { Plugins } from "./plugin.ts"
import { ProjectStore } from "./project/store.ts"
import * as Reactor from "./reactor.ts"
import { type Said, SearchStore } from "./search/store.ts"
import { unwrapped } from "./session/replies.ts"
import { SessionStore } from "./session/store.ts"
import { Transcript } from "./session/transcript.ts"

export * as Search from "./search.ts"

const SHOWN = 50

const ROOM = 200

export interface Answer {
  readonly data: ReadonlyArray<SearchSchema.Hit>
  readonly unread: number
  readonly unanswered: ReadonlyArray<SearchSchema.Unanswered>
}

export const merged = (answers: ReadonlyArray<Answer>): Answer => ({
  data: Text.cap(
    answers.flatMap((answer) => answer.data).sort((a, b) => b.saidAt - a.saidAt),
    SHOWN,
  ).shown,
  unread: answers.reduce((sum, answer) => sum + answer.unread, 0),
  unanswered: answers.flatMap((answer) => answer.unanswered),
})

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

const speakerOf = ({ role, parts }: T.Message): SearchSchema.Speaker => {
  if (role === "assistant") return "agent"
  const text = parts.find((part) => part.type === "text")?.text ?? ""

  return text.startsWith("<vibest-agent-message>") ? "session" : text.startsWith("<vibest-message>") ? "vibest" : "user"
}

const saidOf = (messages: ReadonlyArray<T.Message>): ReadonlyArray<Said> => {
  let saidAt = 0

  return messages.map((message) => {
    saidAt = message.metadata.time ?? saidAt

    return {
      messageId: message.id,
      saidBy: speakerOf(message),
      saidAt,
      text: message.parts.flatMap(saidIn).join("\n"),
    }
  })
}

const linesAround = (text: string, query: string) =>
  Text.around(text, Math.max(0, text.toLowerCase().indexOf(query.toLowerCase())), query.length, ROOM)

export const make = Effect.gen(function* () {
  const store = yield* SearchStore.Service
  const transcript = yield* Transcript.Service
  const sessionStore = yield* SessionStore.Service
  const projectStore = yield* ProjectStore.Service
  const plugins = yield* Plugins.Service
  const self = yield* Identity.Service
  const reactor = yield* Reactor.make
  const lock = yield* Semaphore.make(1)

  const known = new Set(yield* store.sessions)
  const ids = yield* sessionStore.newestSessions
  const fresh = ids.filter((id) => !known.has(id))
  const unread = yield* Ref.make(fresh.length)

  const read = Effect.fn("Search.read")(function* (sessionId: string) {
    const last = yield* store.last(sessionId)
    const { messages, joined } = yield* transcript.since(sessionId, last?.messageId)

    yield* store.replace(sessionId, joined && last !== undefined ? last.id : 0, saidOf(messages))
  }, lock.withPermits(1))

  const readAll = Effect.gen(function* () {
    for (const id of [...fresh, ...ids.filter((id) => known.has(id))]) {
      const [took] = yield* Effect.timed(Reactor.logFailure(`read ${id} for search`)(read(id)))

      if (!known.has(id)) yield* Ref.update(unread, (left) => left - 1)

      yield* Effect.sleep(took)
    }
  })

  yield* reactor.on(
    [
      SessionEvent.ExecutionCompleted,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
      SessionEvent.Archived,
    ],
    (event) => read(event.data.sessionId),
  )
  yield* Effect.forkIn(Effect.andThen(plugins.settled, readAll), yield* Effect.scope)

  return {
    find: Effect.fn("Search.find")(function* (query: string) {
      const found = yield* store.newest(query, SHOWN)

      const data = yield* Effect.forEach(found, ({ sessionId, messageId, saidBy, saidAt, text }) =>
        Effect.gen(function* () {
          const session = yield* sessionStore.getSession(SessionId.make(sessionId))

          if (session === undefined) return []

          return [
            {
              environmentId: self.id,
              sessionId: session.id,
              title: session.title,
              projectId: session.projectId,
              projectDirectory: (yield* projectStore.projectDirectory(session.projectId)) ?? null,
              messageId,
              saidBy,
              saidAt,
              text: linesAround(text, query),
            },
          ]
        }),
      )

      return { data: data.flat(), unread: yield* Ref.get(unread), unanswered: [] } satisfies Answer
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Search") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    SearchStore.node,
    Transcript.node,
    SessionStore.node,
    ProjectStore.node,
    Plugins.node,
    Identity.node,
    Bus.node,
  ],
})
