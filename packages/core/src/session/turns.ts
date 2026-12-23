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

type Moment = "before" | "after" | "back" | "undone"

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

const LINE = /\/(\d+)\/(before|after|back|undone) ([0-9a-f]+)$/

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

const undoOf = (sessionId: string, undone: string | undefined, now: string) =>
  undone === undefined || undone === now ? null : `vibest turn restore ${sessionId}`

export interface Goal {
  readonly turn: number
  readonly tree: string
  readonly from: { readonly executionId: number; readonly before: string }
}

export const goalOf = (saved: ReadonlyMap<number, Saved>, executionId: number | null): Goal | undefined => {
  if (executionId !== null) {
    const before = saved.get(executionId)?.before

    return before === undefined ? undefined : { turn: executionId, tree: before, from: { executionId, before } }
  }

  const turn = Math.max(...[...saved].flatMap(([id, { undone }]) => (undone === undefined ? [] : [id])))
  const { undone, back, after, before } = saved.get(turn) ?? {}

  return undone === undefined
    ? undefined
    : { turn, tree: undone, from: { executionId: turn + 1, before: back ?? after ?? before ?? undone } }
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

  const drop = (at: Place, ref: string) => git(at.directory, [...NO_HOOKS, "update-ref", "-d", ref])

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

  const changed = (
    at: Place,
    from: string,
    to: string,
    only: "ADMT" | "A" | "D" = "ADMT",
  ): Effect.Effect<ReadonlyArray<string>> =>
    from === to
      ? Effect.succeed([])
      : git(at.directory, [...Vcs.DIFF, "--name-only", "-z", `--diff-filter=${only}`, from, to]).pipe(
          Effect.map(Vcs.nul),
          Effect.orDie,
        )

  const track = (at: Place, files: ReadonlyArray<string>) =>
    git(at.directory, ["update-index", "--add", "-z", "--stdin"], {
      env: { GIT_INDEX_FILE: at.index },
      stdin: Stream.encodeText(Stream.make(files.map((file) => `${file}\0`).join(""))),
    })

  const isFile = (file: string) =>
    fs.stat(file).pipe(
      Effect.map(({ type }) => type === "File"),
      Effect.orElseSucceed(() => false),
    )

  const saveOver = Effect.fnUntraced(function* (at: Place, tree: string) {
    const now = yield* save(at)

    const ignored = yield* Effect.filter(yield* changed(at, now, tree, "A"), (file) =>
      isFile(path.join(at.directory, file)),
    )

    if (ignored.length === 0) return now
    yield* track(at, ignored)

    return (yield* onIndex(at, ["write-tree"])).trim()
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

  const putBack = Effect.fnUntraced(function* (at: Place, now: string, tree: string) {
    const added = new Set(yield* changed(at, now, tree, "D"))
    yield* onIndex(at, ["read-tree", "-m", tree])
    yield* onIndex(at, ["checkout-index", "--all", "--force", "--index", "--quiet"])
    const loose = Vcs.nul(yield* onIndex(at, ["ls-files", "--others", "--exclude-standard", "-z"]))
    const removed = loose.filter((file) => added.has(file))

    if (removed.length > 0) {
      yield* track(at, removed)
      yield* onIndex(at, ["read-tree", "-m", "-u", tree])
    }

    for (const file of removed) added.delete(file)

    return added
  })

  const restoreIdle = Effect.fnUntraced(function* (sessionId: Session.Id, executionId: number | null, yes: boolean) {
    const at = yield* placeOf(sessionId)
    const saved = yield* savedAt(at, sessionId)
    const goal = goalOf(saved, executionId)

    if (executionId !== null) yield* find(sessionId, executionId)

    if (at === undefined || goal === undefined) return yield* new TurnUnavailable({ sessionId, executionId })
    const turn = yield* find(sessionId, goal.turn)

    if ((yield* sessionStore.openExecution(sessionId)) !== undefined)
      return yield* new SessionBusy({ sessionId, message: `${sessionId} is in a turn; no file was changed` })

    const sessionIds = yield* sessionStore.otherWorkInDirectory(sessionId, turn.allocatedAt)

    if (sessionIds.length > 0)
      return yield* new TurnRestoreRefused({ sessionId, executionId, reason: "shared", sessionIds, files: [] })

    const now = yield* saveOver(at, goal.tree).pipe(Effect.orDie)
    const files = yield* changed(at, now, goal.tree)
    const gaps = yield* Effect.forEach(outsideTurns(saved, goal.from, now), ([from, to]) => changed(at, from, to))

    const outside = new Set(gaps.flat())
    const lost = files.filter((file) => outside.has(file))

    if (lost.length > 0 && !yes)
      return yield* new TurnRestoreRefused({ sessionId, executionId, reason: "changed", sessionIds: [], files: lost })

    if (files.length === 0)
      return { sessionId, executionId, files, undo: undoOf(sessionId, goalOf(saved, null)?.tree, now) }

    const last = Math.max(...saved.keys())
    const { back, undone: earlier } = saved.get(last) ?? {}
    const undone = back === now && earlier !== undefined ? earlier : now
    const returned = executionId === null && undone === goal.tree
    yield* keep(at, refOf(sessionId, last, "undone"), undone).pipe(Effect.orDie)
    const left = yield* putBack(at, now, goal.tree).pipe(Effect.orDie)
    const after = yield* save(at).pipe(Effect.orDie)

    if (executionId !== null) yield* keep(at, refOf(sessionId, last, "back"), after).pipe(Effect.orDie)
    else if (back !== undefined) yield* drop(at, refOf(sessionId, last, "back")).pipe(Effect.orDie)

    if (returned) yield* drop(at, refOf(sessionId, last, "undone")).pipe(Effect.orDie)

    return {
      sessionId,
      executionId,
      files: files.filter((file) => !left.has(file)),
      undo: returned ? null : undoOf(sessionId, undone, after),
    }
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

    restore: Effect.fn("Turns.restore")((sessionId: Session.Id, executionId: number | null, yes: boolean) =>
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
