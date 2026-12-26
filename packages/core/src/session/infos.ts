import { messageOf } from "@vibest/schema/error"
import type { Session as SessionSchema } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Equal, FileSystem, Layer, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { Bus, SessionGitChanged } from "../bus.ts"
import { archived, exitedAt, harnessIdOf, type SessionRow, terminalOf } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { InboxStore } from "../inbox/store.ts"
import { IssueStore } from "../issue/store.ts"
import { outsideGit, workspaceGit } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
import { Runtimes } from "../runtime/registry.ts"
import { WorkflowStore } from "../workflow/store.ts"
import { gitState } from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { SessionLive } from "./live.ts"
import { SessionStore, type SessionFilter, requireSession } from "./store.ts"

export * as Infos from "./infos.ts"

const LIST_CONCURRENCY = 8

const unreadableGit = (error: string): SessionSchema.Git => ({ type: "unknown", error })

const UNREAD_GIT = unreadableGit("git has not answered yet")

const knownGit = (state: Omit<Extract<SessionSchema.Git, { readonly type: "known" }>, "type"> | undefined) =>
  state === undefined ? unreadableGit("git cannot read it") : ({ type: "known", ...state } as const)

const TASK_CUT = 500

const taskOf = (task: string | null) => (task === null ? null : Text.cut(task, TASK_CUT))

const executionOf = (row: SessionRow): SessionSchema.Execution | null => {
  if (row.openExecution !== null)
    return { executionId: row.openExecution.id, outcome: null, summary: "", endedAt: null }

  const last = row.lastExecution

  return last === null
    ? null
    : {
        executionId: last.id,
        outcome: last.outcome,
        summary: Text.firstLine(last.failure?.message.trim() || last.reply?.trim() || ""),
        endedAt: last.endedAt,
      }
}

export const stateOf = (row: SessionRow, waiting: boolean): SessionSchema.State =>
  archived(row)
    ? "archived"
    : waiting
      ? "queued"
      : (row.process?.placedAt ?? null) !== null && exitedAt(row) === null && row.openExecution !== null
        ? "running"
        : row.process?.endReason === "stopped"
          ? "stopped"
          : "open"

export const needsOf = (row: SessionRow): SessionSchema.Needs | null => {
  if (archived(row)) return null

  if (row.status === "blocked" || row.asks) return "answer"

  return row.needsLook && row.openExecution === null ? "look" : null
}

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const harnesses = yield* Harnesses.Service
  const sessionLive = yield* SessionLive.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const issueStore = yield* IssueStore.Service
  const workflowStore = yield* WorkflowStore.Service
  const projectStore = yield* ProjectStore.Service
  const self = yield* Identity.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const git = yield* Git.Service

  const oneRepository = (projectId: string) =>
    Effect.gen(function* () {
      const directory = yield* projectStore.projectDirectory(projectId)
      const repositories = yield* projectStore.projectRemote(projectId)

      if (directory === undefined || repositories.length !== 1) return undefined
      const root = repositories[0]!.path

      return (yield* fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))) === root ? root : undefined
    })

  const readGit = (
    projectId: string,
    worktree: string,
    oneRepoCache?: Map<string, string | undefined>,
  ): Effect.Effect<SessionSchema.Git | null> =>
    Effect.gen(function* () {
      const single =
        oneRepoCache !== undefined && oneRepoCache.has(projectId)
          ? oneRepoCache.get(projectId)
          : yield* oneRepository(projectId).pipe(Effect.tap((v) => Effect.sync(() => oneRepoCache?.set(projectId, v))))

      if (single !== undefined) return knownGit(yield* gitState(worktree))

      const repos = yield* workspaceGit(worktree)

      if (repos) {
        const unsaved = repos.find((r) => !r.saved)

        return knownGit({
          branch: repos.map((r) => `${r.name}=${r.branch}`).join("\n"),
          pushed: repos.every((r) => r.pushed),
          saved: repos.every((r) => r.saved),
          why: unsaved ? `${unsaved.name}: ${unsaved.why}` : "",
        })
      }

      if (yield* outsideGit(worktree)) return null

      return knownGit(yield* gitState(worktree))
    }).pipe(
      Effect.catch((error) => Effect.succeed(unreadableGit(messageOf(error)))),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(Git.Service, git),
    )

  const gitOf = Effect.fn("Session.git")((session: SessionRow) =>
    sessionStore
      .sessionDirectory(session.id)
      .pipe(Effect.flatMap((worktree) => (worktree ? readGit(session.projectId, worktree) : Effect.succeed(null)))),
  )

  const statusOf = (row: SessionRow, sessionGit: SessionSchema.Git | null): SessionSchema.Status => ({
    sessionId: row.id,
    environmentId: self.id,
    status: SessionLive.afterTurn(harnesses.find(harnessIdOf(row)), row, row.status),
    git: sessionGit,
  })

  const readStatus = (before: SessionRow) =>
    Effect.gen(function* () {
      const sessionGit = yield* gitOf(before)
      const row = (yield* sessionStore.getSession(before.id)) ?? before

      if (!archived(row) && !Equal.equals(sessionGit, yield* sessionLive.git(row.id))) {
        yield* sessionLive.setGit(row.id, sessionGit)
        yield* bus.publish(SessionGitChanged, { sessionId: row.id })
      }

      return statusOf(row, sessionGit)
    })

  const infos = (rows: ReadonlyArray<SessionRow>, waiting: ReadonlySet<string>) =>
    Effect.gen(function* () {
      const ids = rows.map((row) => row.id)
      const briefs = yield* sessionStore.sessionBriefs(ids)
      const edges = yield* sessionStore.sessionEdges(ids)
      const directories = yield* sessionStore.sessionDirectories(ids)

      return rows.map((row): SessionSchema.Info => {
        const directory = directories.get(row.id) ?? ""

        return {
          sessionId: row.id,
          environmentId: self.id,
          projectId: row.projectId,
          parentSessionId: row.parentSessionId,
          ...(row.remoteParent !== null && { remoteParent: row.remoteParent }),
          title: row.title,
          agent: row.agent,
          harness: row.choice.harness,
          provider: row.choice.provider,
          model: row.choice.model,
          runtime: row.choice.runtime,
          ...(row.process?.routing && { routing: row.process.routing }),
          directory,
          terminal: terminalOf(row),
          to: edges.get(row.id) ?? [],
          task: taskOf(briefs.get(row.id)?.task ?? null),
          execution: executionOf(row),
          state: stateOf(row, waiting.has(row.id)),
          needs: needsOf(row),
          createdAt: row.createdAt,
          activeAt: row.lastActiveAt,
        }
      })
    })

  const get = Effect.fn("Session.get")(function* (id: SessionSchema.Id) {
    const row = yield* requireSession(sessionStore, id)
    const waiting = new Set(yield* sessionStore.waitQueue(id))

    return (yield* infos([row], waiting))[0]!
  })

  const result = Effect.fn("Session.result")(function* (id: SessionSchema.Id) {
    const session = yield* get(id)

    return { session, reply: (yield* sessionStore.latestReply(id)) ?? null }
  })

  const status = Effect.fn("Session.status")((id: SessionSchema.Id) =>
    Effect.flatMap(requireSession(sessionStore, id), readStatus),
  )

  const lastStatus = Effect.fn("Session.lastStatus")(function* (id: SessionSchema.Id) {
    const row = yield* sessionStore.getSession(id)
    const sessionGit = yield* sessionLive.git(id)

    return row === undefined || archived(row)
      ? undefined
      : statusOf(row, sessionGit === undefined ? UNREAD_GIT : sessionGit)
  })

  const rowsOf = (filter: SessionFilter) =>
    Effect.gen(function* () {
      const queue = yield* sessionStore.waitQueue()
      const rows = yield* sessionStore.listSessions({ ...filter, waiting: filter.waiting ?? queue })

      return { rows, waiting: new Set(queue) }
    })

  const list = Effect.fn("Session.list")((filter: SessionFilter = {}) =>
    rowsOf(filter).pipe(Effect.flatMap(({ rows, waiting }) => infos(rows, waiting))),
  )

  const statuses = Effect.fn("Session.statuses")((filter: SessionFilter = {}) =>
    Effect.gen(function* () {
      const { rows } = yield* rowsOf(filter)

      if (rows.length === 0) return {} satisfies SessionSchema.Statuses
      const ids = rows.map((row) => row.id)
      const directories = yield* sessionStore.sessionDirectories(ids)
      const oneRepoCache = new Map<string, string | undefined>()
      const uniqueTargets = new Map<string, { readonly projectId: string; readonly worktree: string }>()

      for (const row of rows) {
        const worktree = directories.get(row.id) ?? ""

        if (worktree === "") continue
        const key = `${row.projectId}\0${worktree}`

        if (!uniqueTargets.has(key)) uniqueTargets.set(key, { projectId: row.projectId, worktree })
      }

      const uniqueProjectIds = [...new Set([...uniqueTargets.values()].map((t) => t.projectId))]

      yield* Effect.forEach(
        uniqueProjectIds,
        (projectId) =>
          oneRepository(projectId).pipe(Effect.tap((value) => Effect.sync(() => oneRepoCache.set(projectId, value)))),
        { concurrency: LIST_CONCURRENCY, discard: true },
      )

      const gitResults = yield* Effect.forEach(
        [...uniqueTargets.entries()],
        ([key, target]) =>
          readGit(target.projectId, target.worktree, oneRepoCache).pipe(
            Effect.map((sessionGit): readonly [string, SessionSchema.Git | null] => [key, sessionGit]),
          ),
        { concurrency: LIST_CONCURRENCY },
      )

      const gitByKey = new Map(gitResults)
      const refreshedRows = yield* sessionStore.listSessions({ ids, stopped: true, archived: true })
      const refreshedById = new Map(refreshedRows.map((row) => [row.id, row]))
      const entries: Array<readonly [string, SessionSchema.Status]> = []

      for (const before of rows) {
        const worktree = directories.get(before.id) ?? ""
        const sessionGit = worktree === "" ? null : (gitByKey.get(`${before.projectId}\0${worktree}`) ?? null)
        const row = refreshedById.get(before.id) ?? before

        if (!archived(row) && !Equal.equals(sessionGit, yield* sessionLive.git(row.id))) {
          yield* sessionLive.setGit(row.id, sessionGit)
          yield* bus.publish(SessionGitChanged, { sessionId: row.id })
        }

        entries.push([row.id, statusOf(row, sessionGit)])
      }

      return Object.fromEntries(entries) satisfies SessionSchema.Statuses
    }),
  )

  return {
    get,
    result,
    status,
    lastStatus,
    list,
    statuses,
    sentIn: inboxStore.sentIn,
    workflowStatus: workflowStore.newestStatus,
    issuesOf: issueStore.statesOf,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionInfos") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Harnesses.node,
    SessionLive.node,
    SessionStore.node,
    InboxStore.node,
    IssueStore.node,
    WorkflowStore.node,
    ProjectStore.node,
    Identity.node,
    Runtimes.node,
    Git.node,
    PlatformNode.childProcessSpawner,
    PlatformNode.fileSystem,
    PlatformNode.path,
  ],
})
