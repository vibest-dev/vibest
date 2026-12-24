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

type Refs = Readonly<Record<string, string | null>>

type FileChange = Omit<Turn.RestoreFile, "outside">

interface Place {
  readonly directory: string
  readonly index: string
}

const SAVE_WAIT = "1500 millis"
const ALONE = ["-c", "core.hooksPath=/dev/null", "-c", "submodule.recurse=false"]
const DIFFS_AT_ONCE = 4

const refsOf = (sessionId: string) => `refs/vibest/turns/${sessionId}`

const REPOSITORY = /^160000 [^\t]*\t(.*)$/s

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

const parentsOf = (file: string) =>
  file
    .split("/")
    .slice(0, -1)
    .map((_, i, names) => names.slice(0, i + 1).join("/"))

export const blockedBy = (loose: ReadonlySet<string>, files: ReadonlyArray<string>): ReadonlyArray<string> => {
  const folders = new Set([...loose].flatMap(parentsOf))

  return files.filter(
    (file) => folders.has(file) || parentsOf(file).some((parent) => loose.has(parent) || loose.has(`${parent}/`)),
  )
}

export interface Goal {
  readonly turn: number
  readonly tree: string
  readonly returning: boolean
  readonly from: { readonly executionId: number; readonly before: string }
}

export const goalOf = (saved: ReadonlyMap<number, Saved>, executionId: number | null): Goal | undefined => {
  if (executionId !== null) {
    const before = saved.get(executionId)?.before

    return before === undefined
      ? undefined
      : { turn: executionId, tree: before, returning: false, from: { executionId, before } }
  }

  const turn = Math.max(...[...saved].flatMap(([id, { undone }]) => (undone === undefined ? [] : [id])))
  const { undone, back, after, before } = saved.get(turn) ?? {}

  return undone === undefined
    ? undefined
    : {
        turn,
        tree: undone,
        returning: true,
        from: { executionId: turn + 1, before: back ?? after ?? before ?? undone },
      }
}

export const recordOf = (saved: ReadonlyMap<number, Saved>, goal: Goal, now: string) => {
  const last = Math.max(...saved.keys())
  const { back, undone: earlier } = saved.get(last) ?? {}
  const undone = back === now && earlier !== undefined ? earlier : now
  const older = earlier === undone || earlier === goal.tree ? undefined : earlier
  const returned = goal.returning && undone === goal.tree

  const before = { undone, ...(older !== undefined && { [`undone-${older}`]: older }) }

  const after = (tree: string) => ({
    ...(!goal.returning && { back: tree }),
    ...(goal.returning && back !== undefined && { back: null }),
    ...(returned && { undone: null }),
  })

  return { last, older, returned, before, after }
}

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const projectStore = yield* ProjectStore.Service
  const sessionLocks = yield* SessionLocks.Service
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const reactor = yield* Reactor.make
  const { git, repository, countsOf, statuses, changes } = yield* Vcs.makeGit
  const folders = yield* KeyedMutex.make<string>()
  const starting = yield* FiberMap.make<string>()

  const placeOf = Effect.fnUntraced(function* (sessionId: string) {
    const row = yield* sessionStore.sessionIdentity(sessionId)

    return row === undefined || row.directory === ""
      ? undefined
      : { directory: row.directory, index: layout.turnIndex(row.projectId, row.id) }
  })

  const onIndex = (at: Place, args: ReadonlyArray<string>, stdin?: string) =>
    git(at.directory, [...ALONE, ...args], {
      env: { GIT_INDEX_FILE: at.index },
      ...(stdin !== undefined && { stdin: Stream.encodeText(Stream.make(stdin)) }),
    })

  const onFiles = (at: Place, args: ReadonlyArray<string>, files: ReadonlyArray<string>) =>
    files.length === 0
      ? Effect.void
      : onIndex(at, [...args, "-z", "--stdin"], files.map((file) => `${file}\0`).join(""))

  const treeOf = (at: Place) => Effect.map(onIndex(at, ["write-tree"]), (tree) => tree.trim())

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

    return yield* treeOf(at)
  })

  const updateRefs = (directory: string, lines: string) =>
    lines === ""
      ? Effect.void
      : git(directory, [...ALONE, "update-ref", "--stdin"], { stdin: Stream.encodeText(Stream.make(lines)) })

  const record = (at: Place, sessionId: string, turn: number, refs: Refs) =>
    updateRefs(
      at.directory,
      Object.entries(refs)
        .map(([name, tree]) => {
          const ref = `${refsOf(sessionId)}/${turn}/${name}`

          return tree === null ? `delete ${ref}\n` : `update ${ref} ${tree}\n`
        })
        .join(""),
    )

  const note = (sessionId: string, executionId: number, moment: "before" | "after") =>
    Effect.gen(function* () {
      const at = yield* placeOf(sessionId)

      if (at !== undefined) yield* record(at, sessionId, executionId, { [moment]: yield* save(at) })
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

      yield* updateRefs(directory, refs)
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

  const changed = (at: Place, from: string, to: string): Effect.Effect<ReadonlyArray<FileChange>> =>
    from === to ? Effect.succeed([]) : statuses(at.directory, ["--ignore-submodules=all", from, to]).pipe(Effect.orDie)

  const others = (at: Place, ...only: ReadonlyArray<string>) =>
    Effect.map(onIndex(at, ["ls-files", "--others", "-z", ...only]), (text) => new Set(Vcs.nul(text)))

  const repositories = (at: Place) =>
    Effect.map(onIndex(at, ["ls-files", "--stage", "-z"]), (text) =>
      Vcs.nul(text).flatMap((line) => {
        const folder = REPOSITORY.exec(line)?.[1]

        return folder === undefined ? [] : [`${folder}/`]
      }),
    )

  const compare = Effect.fnUntraced(function* (at: Place, tree: string) {
    const saved = yield* save(at)
    const files = yield* changed(at, saved, tree)
    const written = files.filter(({ status }) => status !== "deleted")

    if (written.length === 0) return { now: saved, to: tree, files, left: [] }
    const loose = yield* others(at)

    const left = blockedBy(
      new Set([...loose, ...(yield* repositories(at))]),
      written.map(({ file }) => file),
    )

    yield* onFiles(
      at,
      ["update-index", "--add"],
      written.flatMap(({ file, status }) => (status === "added" && loose.has(file) ? [file] : [])),
    )

    const now = yield* treeOf(at)

    if (left.length === 0) return { now, to: tree, files: yield* changed(at, now, tree), left }
    const goal = { ...at, index: `${at.index}.goal` }
    yield* onIndex(goal, ["read-tree", tree])
    yield* onFiles(goal, ["update-index", "--force-remove"], left)
    const to = yield* treeOf(goal)
    yield* fs.remove(goal.index)

    return { now, to, files: yield* changed(at, now, to), left }
  })

  const heldOnlyBy = Effect.fnUntraced(function* (at: Place, tree: string, now: string, saved: Iterable<Saved>) {
    const trees = new Set([now, ...[...saved].flatMap((moments) => Object.values(moments))])
    trees.delete(tree)

    const [first = [], ...rest] = yield* Effect.forEach(
      trees,
      (other) =>
        Effect.map(changed(at, other, tree), (files) =>
          files.flatMap(({ file, status }) => (status === "deleted" ? [] : [file])),
        ),
      { concurrency: DIFFS_AT_ONCE },
    )

    const sets = rest.map((files) => new Set(files))

    return first.filter((file) => sets.every((files) => files.has(file)))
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

  const putBack = Effect.fnUntraced(function* (at: Place, tree: string, files: ReadonlyArray<FileChange>) {
    const gone = files.flatMap(({ file, status }) => (status === "deleted" ? [file] : []))
    yield* onIndex(at, ["read-tree", "-m", tree])

    yield* onFiles(
      at,
      ["checkout-index", "--force", "--index", "--quiet"],
      files.flatMap(({ file, status }) => (status === "deleted" ? [] : [file])),
    )

    const loose = yield* others(at, "--exclude-standard")
    const removed = gone.filter((file) => loose.has(file))

    if (removed.length > 0) {
      yield* onFiles(at, ["update-index", "--add"], removed)
      yield* onIndex(at, ["read-tree", "-m", "-u", "--no-sparse-checkout", tree])
    }

    return removed.length === gone.length ? new Set<string>() : yield* others(at)
  })

  const restoreIdle = Effect.fnUntraced(function* (sessionId: Session.Id, executionId: number | null, yes: boolean) {
    const at = yield* placeOf(sessionId)
    const saved = yield* savedAt(at, sessionId)
    const goal = goalOf(saved, executionId)
    const turnId = executionId ?? goal?.turn
    const turn = turnId === undefined ? undefined : yield* find(sessionId, turnId)

    if (at === undefined || goal === undefined || turn === undefined)
      return yield* new TurnUnavailable({ sessionId, executionId })

    if ((yield* sessionStore.openExecution(sessionId)) !== undefined)
      return yield* new SessionBusy({ sessionId, message: `${sessionId} is in a turn; no file was changed` })

    const sessionIds = yield* sessionStore.otherWorkInDirectory(sessionId, turn.allocatedAt)

    if (sessionIds.length > 0) return yield* new TurnRestoreRefused({ sessionId, executionId, sessionIds })

    const { now, to, files, left } = yield* compare(at, goal.tree).pipe(Effect.orDie)
    const { last, older, returned, before, after } = recordOf(saved, { ...goal, tree: to }, now)
    const gaps = yield* Effect.forEach(outsideTurns(saved, goal.from, now), ([a, b]) => changed(at, a, b))
    const outside = new Set(gaps.flatMap((changes) => changes.map(({ file }) => file)))

    const heldFiles = older === undefined || files.length === 0 ? [] : yield* heldOnlyBy(at, older, now, saved.values())

    const answer: Turn.Restore = {
      sessionId,
      executionId,
      directory: at.directory,
      files: files.map(({ file, status }) => ({ file, status, outside: outside.has(file) })),
      left,
      older: heldFiles.length === 0 ? null : { ref: `${refsOf(sessionId)}/${last}/undone-${older}`, files: heldFiles },
      undo: null,
    }

    if (!yes || files.length === 0) return answer
    yield* record(at, sessionId, last, before).pipe(Effect.orDie)
    const stayed = yield* putBack(at, to, files).pipe(Effect.orDie)
    yield* record(at, sessionId, last, after(yield* save(at).pipe(Effect.orDie))).pipe(Effect.orDie)

    return {
      ...answer,
      files: answer.files.filter(({ file, status }) => status !== "deleted" || !stayed.has(file)),
      undo: returned ? null : `vibest turn restore ${sessionId}`,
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
