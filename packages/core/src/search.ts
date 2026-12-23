import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import type { Search as SearchSchema } from "@vibest/schema/search"
import { SessionEvent } from "@vibest/schema/session-event"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Config as Env, Context, Effect, FileSystem, Layer, Ref } from "effect"

import { Bus } from "./bus.ts"
import { Config } from "./config.ts"
import { PlatformNode } from "./effect/platform.ts"
import { Identity } from "./identity.ts"
import { Plugins } from "./plugin.ts"
import { ProjectStore } from "./project/store.ts"
import * as Reactor from "./reactor.ts"
import { SearchIndex } from "./search/search-index.ts"
import { SessionStore } from "./session/store.ts"

export * as Search from "./search.ts"

const SHOWN = 50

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

export interface Interface {
  readonly find: (query: string) => Effect.Effect<Answer>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Search") {}

const switchedOff = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const layout = yield* Layout
  const { id, name } = yield* Identity.Service

  yield* Effect.forEach(["", "-wal", "-shm"], (suffix) =>
    Effect.ignore(fs.remove(`${layout.searchDatabase}${suffix}`, { force: true })),
  )

  const answer: Answer = {
    data: [],
    unread: 0,
    unanswered: [{ environmentId: id, name, message: `the search is switched off in ${layout.config} on ${name}` }],
  }

  return Service.of({ find: () => Effect.succeed(answer) })
})

const switchedOn = Effect.gen(function* () {
  const index = yield* SearchIndex.Service
  const sessionStore = yield* SessionStore.Service
  const projectStore = yield* ProjectStore.Service
  const plugins = yield* Plugins.Service
  const self = yield* Identity.Service
  const reactor = yield* Reactor.make
  const userHome = yield* Env.String("HOME").pipe(Env.withDefault(""))
  const ids = yield* sessionStore.newestSessions
  const unread = yield* Ref.make(ids.length)

  const read = Effect.fn("Search.read")(function* (sessionId: string) {
    const row = yield* sessionStore.sessionIdentity(sessionId)
    const { harness, directory, harnessSessionId = null } = row ?? {}

    yield* index.read(
      sessionId,
      harness === undefined || directory === undefined || harnessSessionId === null
        ? undefined
        : { harness, userHome, directory, harnessSessionId },
    )
  })

  const readAll = Effect.gen(function* () {
    const known = new Set(yield* index.known(ids))
    const fresh = ids.filter((id) => !known.has(id))
    yield* Ref.set(unread, fresh.length)

    for (const id of [...fresh, ...ids.filter((id) => known.has(id))]) {
      yield* Reactor.logFailure(`read ${id} for search`)(read(id))

      if (!known.has(id)) yield* Ref.update(unread, (left) => left - 1)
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

  return Service.of({
    find: Effect.fn("Search.find")(function* (query: string) {
      const found = yield* index.newest(query, SHOWN)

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
              text,
            },
          ]
        }),
      )

      return { data: data.flat(), unread: yield* Ref.get(unread), unanswered: [] } satisfies Answer
    }),
  })
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { search } = yield* (yield* Config.Service).current

    return yield* search ? switchedOn : switchedOff
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    SearchIndex.node,
    Config.node,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    SessionStore.node,
    ProjectStore.node,
    Plugins.node,
    Identity.node,
    Bus.node,
  ],
})
