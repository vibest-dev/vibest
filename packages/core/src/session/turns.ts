import { Layout } from "@vibest/schema/layout"
import { type PageRequest, pageOf } from "@vibest/schema/page"
import type { Session } from "@vibest/schema/session"
import { SessionBusy } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Text } from "@vibest/schema/text"
import { Turn, TurnNotFound, TurnRestoreRefused, TurnUnavailable } from "@vibest/schema/turn"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Fiber, FiberMap, FileSystem, Layer, Option, Path, Predicate, Stream } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { ProjectStore } from "../project/store.ts"
import * as Reactor from "../reactor.ts"
import { Vcs } from "../vcs.ts"
import { SessionLocks } from "./locks.ts"
import { SessionStore } from "./store.ts"

export * as Turns from "./turns.ts"

type Moment = "before" | "after" | "back"

type Saved = Partial<Record<Moment, string>>

interface Place {
  readonly directory: string
  readonly index: string
}

const SAVE_WAIT = "1500 millis"
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"]
const DIFFS_AT_ONCE = 4

const refsOf = (sessionId: string) => `refs/vibest/turns/${sessionId}`

const refOf = (sessionId: string, executionId: number, moment: Moment) =>
  `${refsOf(sessionId)}/${executionId}/${moment}`

const LINE = /\/(\d+)\/(before|after|back) ([0-9a-f]+)$/

export const savedOf = (refs: string): ReadonlyMap<number, Saved> => {
  const turns = new Map<number, Saved>()

  for (const line of refs.split("\n")) {
    const match = LINE.exec(line)

    if (match === null) continue
    const executionId = Number(match[1])
    turns.set(executionId, { ...turns.get(executionId), [match[2]!]: match[3]! })
  }

  return turns
}

export const outsideTurns = (
  saved: ReadonlyMap<number, Saved>,
  from: { readonly executionId: number; readonly before: string },
  now: string,
): ReadonlyArray<readonly [string, string]> => {
  const later = [...saved].filter(([id]) => id >= from.executionId).toSorted(([a], [b]) => a - b)
  const gaps: Array<readonly [string, string]> = []
  let at = from.before

  for (const [, { before, after, back }] of later) {
    const start = before ?? after

    if (start !== undefined) gaps.push([at, start])
    at = back ?? after ?? before ?? at
  }

  return [...gaps, [at, now] as const].filter(([a, b]) => a !== b)
}

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const projectStore = yield* ProjectStore.Service
  const sessionLocks = yield* SessionLocks.Service
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const reactor = yield* Reactor.make
  const { git, repository, countsOf, changes } = yield* Vcs.makeGit
  const folders = yield* KeyedMutex.make<string>()
  const starting = yield* FiberMap.make<string>()

  const placeOf = Effect.fnUntraced(function* (sessionId: string) {
    const row = yield* sessionStore.sessionIdentity(sessionId)

    return row === undefined || row.directory === ""
      ? undefined
      : { directory: row.directory, index: layout.turnIndex(row.projectId, row.id) }
  })

  const onIndex = (at: Place, args: ReadonlyArray<string>) =>
    git(at.directory, [...NO_HOOKS, ...args], { env: { GIT_INDEX_FILE: at.index } })

  const copyIndex = Effect.fnUntraced(function* (at: Place) {
    if (yield* fs.exists(at.index)) return
    const own = (yield* git(at.directory, ["rev-parse", "--path-format=absolute", "--git-path", "index"])).trim()
    yield* fs.makeDirectory(path.dirname(at.index), { recursive: true })

    if (yield* fs.exists(own)) yield* fs.copyFile(own, at.index)
  })

  const save = Effect.fn("Turns.save")(function* (at: Place) {
    yield* repository(at.directory)
    yield* copyIndex(at)
    yield* onIndex(at, ["add", "--all"])

    return (yield* onIndex(at, ["write-tree"])).trim()
  })

  const keep = (at: Place, ref: string, tree: string) => git(at.directory, [...NO_HOOKS, "update-ref", ref, tree])

  const note = (sessionId: string, executionId: number, moment: "before" | "after") =>
    Effect.gen(function* () {
      const at = yield* placeOf(sessionId)

      if (at !== undefined) yield* keep(at, refOf(sessionId, executionId, moment), yield* save(at))
    }).pipe(
      Effect.catchTag("NotInRepository", () => Effect.void),
      folders.withLock(sessionId),
      Reactor.logFailure(`save the files of ${sessionId} ${moment} turn ${executionId}`),
    )

  const forget = (sessionId: string) =>
    Effect.gen(function* () {
      const row = yield* sessionStore.sessionIdentity(sessionId)
      const directory = row && (yield* projectStore.projectDirectory(row.projectId))

      if (directory === undefined) return

      const refs = yield* git(directory, ["for-each-ref", "--format=delete %(refname)", refsOf(sessionId)]).pipe(
        Effect.orElseSucceed(() => ""),
      )

      if (refs !== "")
        yield* git(directory, [...NO_HOOKS, "update-ref", "--stdin"], { stdin: Stream.encodeText(Stream.make(refs)) })
    }).pipe(folders.withLock(sessionId))

  yield* reactor.on(
    [
      SessionEvent.ExecutionAllocated,
      SessionEvent.ExecutionCompleted,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
      SessionEvent.Archived,
    ],
    (event): Effect.Effect<unknown, unknown> => {
      const { sessionId } = event.data

      if (event.type === "session.archived") return forget(sessionId)

      return event.type === "session.execution.allocated"
        ? FiberMap.run(starting, sessionId, note(sessionId, event.data.executionId, "before"))
        : note(sessionId, event.data.executionId, "after")
    },
  )

  const savedAt = (at: Place | undefined, sessionId: string) =>
    at === undefined
      ? Effect.succeed(savedOf(""))
      : git(at.directory, ["for-each-ref", "--format=%(refname) %(objectname)", refsOf(sessionId)]).pipe(
          Effect.map(savedOf),
          Effect.orElseSucceed(() => savedOf("")),
        )

  const settledAt = (at: Place | undefined, sessionId: string) =>
    savedAt(at, sessionId).pipe(folders.withLock(sessionId))

  const find = Effect.fnUntraced(function* (sessionId: string, executionId: number) {
    const [turn] = yield* sessionStore.turns(sessionId, 1, executionId + 1)

    return turn?.executionId === executionId ? turn : yield* new TurnNotFound({ sessionId, executionId })
  })

  const changed = Effect.fnUntraced(function* (at: Place, from: string, to: string) {
    return from === to ? [] : [...(yield* countsOf(at.directory, [from, to]).pipe(Effect.orDie)).keys()]
  })

  const changesOf = Effect.fnUntraced(function* (at: Place | undefined, saved: Saved | undefined) {
    if (at === undefined || saved?.before === undefined || saved.after === undefined) return null
    const counts = [...(yield* countsOf(at.directory, [saved.before, saved.after]).pipe(Effect.orDie)).values()]

    return {
      fileCount: counts.length,
      additions: counts.reduce((sum, file) => sum + file.additions, 0),
      deletions: counts.reduce((sum, file) => sum + file.deletions, 0),
    }
  })

  const putBack = Effect.fnUntraced(function* (at: Place, tree: string) {
    yield* onIndex(at, ["read-tree", "-m", tree])
    yield* onIndex(at, ["checkout-index", "--all", "--force", "--index", "--quiet"])
    yield* onIndex(at, ["clean", "-d", "--force", "--quiet"])
  })

  const restoreIdle = Effect.fnUntraced(function* (sessionId: Session.Id, executionId: number, yes: boolean) {
    const turn = yield* find(sessionId, executionId)

    if ((yield* sessionStore.openExecution(sessionId)) !== undefined)
      return yield* new SessionBusy({ sessionId, message: `${sessionId} is in a turn; no file was changed` })

    const sessionIds = yield* sessionStore.otherWorkInDirectory(sessionId, turn.allocatedAt)

    if (sessionIds.length > 0)
      return yield* new TurnRestoreRefused({ sessionId, executionId, reason: "shared", sessionIds, files: [] })

    const at = yield* placeOf(sessionId)
    const saved = yield* savedAt(at, sessionId)
    const before = saved.get(executionId)?.before

    if (at === undefined || before === undefined) return yield* new TurnUnavailable({ sessionId, executionId })
    const now = yield* save(at).pipe(Effect.orDie)
    const files = yield* changed(at, now, before)

    const gaps = yield* Effect.forEach(outsideTurns(saved, { executionId, before }, now), ([from, to]) =>
      changed(at, from, to),
    )

    const outside = new Set(gaps.flat())
    const lost = files.filter((file) => outside.has(file))

    if (lost.length > 0 && !yes)
      return yield* new TurnRestoreRefused({ sessionId, executionId, reason: "changed", sessionIds: [], files: lost })

    if (files.length > 0) yield* putBack(at, before).pipe(Effect.orDie)
    yield* keep(at, refOf(sessionId, Math.max(...saved.keys()), "back"), before).pipe(Effect.orDie)

    return { sessionId, executionId, files }
  })

  return {
    beforeSaved: Effect.fn("Turns.beforeSaved")(function* (sessionId: string) {
      const saving = yield* FiberMap.get(starting, sessionId)

      if (Option.isNone(saving)) return
      const done = yield* Fiber.await(saving.value).pipe(Effect.timeoutOption(SAVE_WAIT))

      if (Option.isSome(done)) return
      yield* FiberMap.remove(starting, sessionId)
      yield* Effect.logWarning("the files before a turn were not saved in time", { sessionId })
    }),

    list: Effect.fn("Turns.list")(function* (sessionId: Session.Id, page: PageRequest) {
      const before = page.after?.[0]
      const rows = yield* sessionStore.turns(sessionId, page.limit + 1, Predicate.isNumber(before) ? before : undefined)
      const { data, next } = pageOf(rows, page.limit, (row) => [row.executionId])
      const at = yield* placeOf(sessionId)
      const saved = yield* settledAt(at, sessionId)

      const turns = yield* Effect.forEach(
        data,
        ({ reply, ...row }) =>
          Effect.map(changesOf(at, saved.get(row.executionId)), (changes): Turn.Info => ({
            ...row,
            summary: Text.firstLine(reply?.trim() ?? ""),
            changes,
          })),
        { concurrency: DIFFS_AT_ONCE },
      )

      return { data: turns, next }
    }),

    diff: Effect.fn("Turns.diff")(function* (sessionId: Session.Id, executionId: number) {
      const turn = yield* find(sessionId, executionId)
      const at = yield* placeOf(sessionId)
      const saved = (yield* settledAt(at, sessionId)).get(executionId)

      if (at === undefined || saved?.before === undefined) return yield* new TurnUnavailable({ sessionId, executionId })

      const after =
        turn.outcome === null ? yield* save(at).pipe(folders.withLock(sessionId), Effect.orDie) : saved.after

      if (after === undefined) return yield* new TurnUnavailable({ sessionId, executionId })

      return yield* changes(at.directory, [saved.before, after]).pipe(Effect.orDie)
    }),

    restore: Effect.fn("Turns.restore")((sessionId: Session.Id, executionId: number, yes: boolean) =>
      restoreIdle(sessionId, executionId, yes).pipe(folders.withLock(sessionId), sessionLocks.locked(sessionId)),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Turns") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    SessionStore.node,
    ProjectStore.node,
    SessionLocks.node,
    PlatformNode.layout,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.childProcessSpawner,
  ],
})
