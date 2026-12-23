import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { ProcessEvent } from "@vibest/schema/process-event"
import type { Search as SearchSchema } from "@vibest/schema/search"
import { SessionEvent } from "@vibest/schema/session-event"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Config as Env, Context, Effect, FileSystem, Layer, Semaphore } from "effect"

import { Bus } from "./bus.ts"
import { Config } from "./config.ts"
import { PlatformNode } from "./effect/platform.ts"
import { Identity } from "./identity.ts"
import { InboxStore } from "./inbox/store.ts"
import { Plugins } from "./plugin.ts"
import { ProjectStore } from "./project/store.ts"
import * as Reactor from "./reactor.ts"
import type { RemoteScope } from "./remote/sql.ts"
import { SearchIndex } from "./search/search-index.ts"
import { SessionStore } from "./session/store.ts"
import { handedOver } from "./session/transcript.ts"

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
  readonly find: (query: string, scope?: RemoteScope) => Effect.Effect<Answer>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Search") {}

const unanswered = Effect.map(Identity.Service, ({ id, name }) => (message: string): Answer => ({
  data: [],
  unread: 0,
  unanswered: [{ environmentId: id, name, message }],
}))

const switchedOff = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const layout = yield* Layout
  const { name } = yield* Identity.Service
  const files = ["", "-wal", "-shm"].map((suffix) => `${layout.searchDatabase}${suffix}`)

  const [left] = yield* Effect.partition(files, (file) =>
    fs
      .remove(file, { force: true })
      .pipe(Effect.catch((error) => Effect.andThen(Effect.logError(`remove ${file}`, error), Effect.fail(file)))),
  )

  const off = `the search is switched off in ${layout.config} on ${name}`

  const answer = (yield* unanswered)(
    left.length === 0 ? off : `${off}, but its copy could not be removed: delete ${left.join(" and ")}`,
  )

  return Service.of({ find: () => Effect.succeed(answer) })
})

const switchedOn = Effect.gen(function* () {
  const index = yield* SearchIndex.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const projectStore = yield* ProjectStore.Service
  const plugins = yield* Plugins.Service
  const self = yield* Identity.Service
  const reactor = yield* Reactor.make
  const background = yield* Effect.scope
  const reading = yield* Semaphore.make(1)
  const userHome = yield* Env.String("HOME").pipe(Env.withDefault(""))
  const ids = yield* sessionStore.newestSessions
  const unread = new Set(ids)

  const broken = (yield* unanswered)(`the search does not work on ${self.name}; the log of vibestd there says why`)

  const currentOf = (sessionId: string) =>
    Effect.map(sessionStore.sessionIdentity(sessionId), (row): SearchIndex.Current => {
      if (row === undefined || row.harnessSessionId === null) return { sessionId, conversation: undefined }
      const { harness, directory, harnessSessionId } = row

      return { sessionId, conversation: { harness, userHome, directory, harnessSessionId } }
    })

  const turnsSince = Effect.fnUntraced(function* (sessionId: string, since: number) {
    const executions = yield* sessionStore.executionsSince(sessionId, since)

    return { since, executions, handed: yield* handedOver(inboxStore, sessionId, executions) }
  })

  const read = Effect.fn("Search.read")(
    function* (sessionId: string) {
      const current = yield* currentOf(sessionId)
      let since = yield* index.read(current)

      while (since !== undefined) since = yield* index.read(current, yield* turnsSince(sessionId, since))
    },
    (reads, sessionId) =>
      reads.pipe(
        reading.withPermits(1),
        Effect.onExit(({ _tag }) =>
          Effect.sync(() => (_tag === "Success" ? unread.delete(sessionId) : unread.add(sessionId))),
        ),
        Reactor.logFailure(`read ${sessionId} for the search`),
      ),
  )

  const readAll = Effect.gen(function* () {
    const known = new Set(yield* Effect.sandbox(index.known(ids)).pipe(Effect.retry({ times: 2 })))

    for (const id of known) unread.delete(id)
    const fresh = ids.filter((id) => !known.has(id))

    for (const id of [...fresh, ...ids.filter((id) => known.has(id))]) yield* read(id)
  })

  yield* reactor.on(
    [
      SessionEvent.ExecutionCompleted,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
      SessionEvent.HandedOff,
      SessionEvent.Archived,
      ProcessEvent.Updated,
    ],
    (event) => read(event.data.sessionId),
  )
  yield* plugins.settled.pipe(
    Effect.andThen(readAll),
    Reactor.logFailure("read the conversations for the search"),
    Effect.forkIn(background),
  )

  return Service.of({
    find: Effect.fn("Search.find")(
      function* (query: string, scope?: RemoteScope) {
        const allowed = scope && (yield* sessionStore.sessionsFor(scope))
        const found = yield* index.newest(query, SHOWN, allowed)
        const copies = yield* index.copies(yield* Effect.forEach(found, ({ sessionId }) => currentOf(sessionId)))
        const changed = found.filter((_, n) => copies[n] !== "same")
        yield* Effect.forkIn(
          Effect.forEach(changed, ({ sessionId }) => read(sessionId)),
          background,
        )

        const data = yield* Effect.forEach(
          found.filter((_, n) => copies[n] !== "gone"),
          ({ sessionId, messageId, saidBy, saidAt, text }) =>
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

        return { data: data.flat(), unread: unread.size, unanswered: [] } satisfies Answer
      },
      Effect.catchCause((cause) => Effect.as(Effect.logError("search the conversations", cause), broken)),
    ),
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
    InboxStore.node,
    ProjectStore.node,
    Plugins.node,
    Identity.node,
    Bus.node,
  ],
})
