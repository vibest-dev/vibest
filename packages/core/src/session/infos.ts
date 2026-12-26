import { messageOf } from "@vibest/schema/error"
import type { Session as SessionSchema } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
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
import { HarnessStates } from "./harness-state.ts"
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

export const needsOf = (row: SessionRow, status = row.status): SessionSchema.Needs | null => {
  if (archived(row)) return null

  if (status === "blocked" || row.asks) return "answer"

  return row.needsLook && row.openExecution === null ? "look" : null
}

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const harnesses = yield* Harnesses.Service
  const sessionLive = yield* SessionLive.Service
  const harnessStates = yield* HarnessStates.Service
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

  let gitEpoch = 0

  const oneRepository = (projectId: string, cache?: Map<string, string | undefined>) =>
    Effect.gen(function* () {
      if (cache?.has(projectId)) return cache.get(projectId)
      const directory = yield* projectStore.projectDirectory(projectId)
      const repositories = yield* projectStore.projectRemote(projectId)

      const found =
        directory === undefined || repositories.length !== 1
          ? undefined
          : (yield* fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))) === repositories[0]!.path
            ? repositories[0]!.path
            : undefined

      cache?.set(projectId, found)

      return found
    })

  const readGit = (projectId: string, worktree: string, oneRepoCache?: Map<string, string | undefined>) =>
    Effect.gen(function* () {
      if ((yield* oneRepository(projectId, oneRepoCache)) !== undefined) return knownGit(yield* gitState(worktree))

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
    }).pipe(Effect.catch((error) => Effect.succeed(unreadableGit(messageOf(error)))))

  const withGitEnv = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Git.Service
    >,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(Git.Service, git),
    )

  const gitOf = Effect.fn("Session.git")((session: SessionRow) =>
    withGitEnv(
      sessionStore
        .sessionDirectory(session.id)
        .pipe(Effect.flatMap((worktree) => (worktree ? readGit(session.projectId, worktree) : Effect.succeed(null)))),
    ),
  )

  const statusNow = (row: SessionRow) => SessionLive.afterTurn(harnesses.find(harnessIdOf(row)), row, row.status)

  const statusOf = (row: SessionRow, sessionGit: SessionSchema.Git | null): SessionSchema.Status => ({
    sessionId: row.id,
    environmentId: self.id,
    status: statusNow(row),
    git: sessionGit,
  })

  const publishStatus = (row: SessionRow, sessionGit: SessionSchema.Git | null, epoch: number) =>
    Effect.gen(function* () {
      if (!archived(row) && (yield* sessionLive.setGit(row.id, sessionGit, epoch)))
        yield* bus.publish(SessionGitChanged, { sessionId: row.id })

      return statusOf(row, sessionGit)
    })

  const readStatus = (before: SessionRow) =>
    Effect.gen(function* () {
      const epoch = ++gitEpoch
      const sessionGit = yield* gitOf(before)
      const row = (yield* sessionStore.getSession(before.id)) ?? before

      return yield* publishStatus(row, sessionGit, epoch)
    })

  const infos = (rows: ReadonlyArray<SessionRow>, waiting: ReadonlySet<string>) =>
    Effect.gen(function* () {
      const ids = rows.map((row) => row.id)
      const briefs = yield* sessionStore.sessionBriefs(ids)
      const edges = yield* sessionStore.sessionEdges(ids)

      return rows.map((row): SessionSchema.Info => {
        const brief = briefs.get(row.id)
        const inUse = harnessStates.of(row.id).model

        return {
          sessionId: row.id,
          environmentId: self.id,
          projectId: row.projectId,
          parentSessionId: row.parentSessionId,
          ...(row.remoteParent !== null && { remoteParent: row.remoteParent }),
          title: row.title,
          agent: row.agent,
          harness: row.choice.harness,
          provider: inUse === undefined ? row.choice.provider : inUse.providerId,
          model: inUse?.id ?? row.choice.model,
          variant: inUse?.variant ?? null,
          runtime: row.choice.runtime,
          ...(row.process?.routing && { routing: row.process.routing }),
          directory: brief?.directory ?? "",
          terminal: terminalOf(row),
          to: edges.get(row.id) ?? [],
          task: taskOf(brief?.task ?? null),
          execution: executionOf(row),
          state: stateOf(row, waiting.has(row.id)),
          needs: needsOf(row, statusNow(row)),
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
    rowsOf(filter).pipe(
      Effect.flatMap(({ rows }) =>
        Effect.gen(function* () {
          if (rows.length === 0) return {} satisfies SessionSchema.Statuses

          const briefs = yield* sessionStore.sessionBriefs(rows.map((row) => row.id))

          const groups = new Map<
            string,
            { readonly projectId: string; readonly worktree: string; rows: Array<SessionRow> }
          >()

          for (const row of rows) {
            const worktree = briefs.get(row.id)?.directory ?? ""
            const key = worktree === "" ? "" : `${row.projectId}\0${worktree}`
            const group = groups.get(key)

            if (group === undefined) groups.set(key, { projectId: row.projectId, worktree, rows: [row] })
            else group.rows.push(row)
          }

          const oneRepoCache = new Map<string, string | undefined>()

          const chunks = yield* Effect.forEach(
            [...groups.values()],
            (group) =>
              Effect.gen(function* () {
                const epoch = ++gitEpoch

                const sessionGit =
                  group.worktree === ""
                    ? null
                    : yield* withGitEnv(readGit(group.projectId, group.worktree, oneRepoCache))

                const refreshed = yield* sessionStore.listSessions({
                  ids: group.rows.map((row) => row.id),
                  stopped: true,
                  archived: true,
                })

                const byId = new Map(refreshed.map((row) => [row.id, row]))
                const entries: Array<readonly [string, SessionSchema.Status]> = []

                for (const before of group.rows) {
                  const row = byId.get(before.id) ?? before
                  entries.push([row.id, yield* publishStatus(row, sessionGit, epoch)])
                }

                return entries
              }),
            { concurrency: LIST_CONCURRENCY },
          )

          return Object.fromEntries(chunks.flat()) satisfies SessionSchema.Statuses
        }),
      ),
    ),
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
    HarnessStates.node,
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
