import { it } from "@effect/vitest"
import { executionStateOf, exitedAt, type SessionRow } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { PULLING_PI } from "@vibest/core/fakes/harnesses"
import { settled, EXECUTIONS, until, writeEnd } from "@vibest/core/fakes/observe"
import { findSend, inboxWhere } from "@vibest/core/inbox/sql"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { SessionId } from "@vibest/schema/id"
import type { HarnessId, InboxStatus } from "@vibest/schema/session"
import { Clock, Effect, Ref, type Scope } from "effect"
import { SqlClient } from "effect/sql"

import { sessionFrom, type TestOptions, type TestServices } from "./session.ts"

export const harnessArgv = (argv: ReadonlyArray<string>) =>
  argv[0] === "sh" && argv[1] === "-c" && argv[2]?.includes("VIBEST_CLI_PATH") ? argv.slice(4) : argv

export const harnessOf = (argv: ReadonlyArray<string>) => harnessArgv(argv)[0]

export const nextProcess = (id: SessionId) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const process = (yield* sessionStore.getSession(id))!.process!
    yield* sessionStore.endProcess(id, "restart")

    return yield* sessionStore.startProcess(id, {
      harness: process.harness,
      ...(process.provider && { provider: process.provider }),
      ...(process.model && { model: process.model }),
      ...(process.routing && { routing: process.routing }),
      runtime: process.runtime,
      terminal: process.terminal ?? undefined,
      ...(process.harnessSessionId && { resume: process.harnessSessionId }),
    })
  })

export const rootOfProject = (repo: string) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const projectId = yield* projectOf(repo)
    const found = yield* sessionStore.lastOpenedRoot(projectId)

    if (found !== undefined) return found.id

    return (yield* sessionStore.startRoot(
      projectId,
      PULLING_PI.id,
      {
        runtime: RUNTIME,
        target: { id: "test/coord" },
      },
      { agent: "coordinator", projectDirectory: repo },
    )).sessionId
  })

export const runInput = (repo: string, harness: HarnessId = "pi") =>
  Effect.gen(function* () {
    const parentSessionId = yield* rootOfProject(repo)

    return {
      agent: "general",
      root: repo,
      parentSessionId,
      projectId: yield* projectOf(repo),
      name: "task",
      prompt: "do it",
      harness,
      runtime: "herdr",
    } as const
  })

export const runWorking = (repo: string, harness: HarnessId = "pi") =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    yield* (yield* FakeRuntime).seedAgent("test/coord")
    const { sessionId: id } = yield* sessions.run(yield* runInput(repo, harness))

    yield* until(
      sessionStore.getSession(id),
      (w) => !!w && ((w.process?.placedAt ?? null) !== null || exitedAt(w) !== null),
    )
    yield* sessions.check(id)
    yield* settled
    const row = (yield* sessionStore.getSession(id))!

    return { id, row, sessions, sessionStore, inboxStore, entryId: yield* rootOfProject(repo) }
  })

export const idleSession = (repo: string) =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const w = yield* runWorking(repo, "pi")
    yield* herdr.endExecution(w.id)
    const open = yield* w.sessionStore.openExecution(w.id)
    yield* writeEnd(w.id, "pi", { reply: "status: completed", ...(open !== undefined && { executionId: open }) })
    yield* w.sessions.check(w.id)
    yield* settled

    return w
  })

export const sessionWorktree = (id: string) =>
  Effect.gen(function* () {
    const located = yield* (yield* SessionStore.Service).sessionDirectory(id)

    if (!located) return yield* Effect.die(`no worktree for ${id}`)

    return located
  })

export const test = <E>(
  name: string,
  program: Effect.Effect<void, E, TestServices | Scope.Scope>,
  options?: TestOptions,
) => it.effect(name, () => program.pipe(Effect.provide(sessionFrom(options))))

export const pick = (w: SessionRow | undefined) => ({
  status: w?.status,
  executionState: w === undefined ? undefined : executionStateOf(w),
})

export const executionAndSentCounts = (sessionId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const [executions] = yield* sql<{
      n: number
    }>`SELECT count(*) AS n FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${sessionId}`.pipe(Effect.orDie)

    const [sent] = yield* sql<{
      n: number
    }>`SELECT count(*) AS n FROM inbox WHERE sender_session_id = ${sessionId} OR about_session_id = ${sessionId}`.pipe(
      Effect.orDie,
    )

    return { executions: executions!.n, sent: sent!.n }
  })

export const inboxWithStatus = (sessionId: string, status: InboxStatus) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => findSend(sql, sessionId, status)).pipe(Effect.orDie)

export const latestSend = (sessionId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const rows = yield* inboxWhere(
      sql,
      sql`m.recipient_session_id = ${sessionId} AND m.sender_type != 'vibest'`,
      sql`m.id DESC LIMIT 1`,
    ).pipe(Effect.orDie)

    return rows[0]
  })

export const sqlNotices = (sessionId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const rows = yield* sql<{
      message: string
    }>`SELECT m.text AS message FROM inbox m WHERE m.sender_type = 'vibest' AND m.about_session_id = ${sessionId} ORDER BY m.id`.pipe(
      Effect.orDie,
    )

    return rows.map((r) => unwrapped(r.message))
  })

export const limited = { window: "5h", percent: 100, status: "limited" as const, resetAt: null }

export const readyCandidates = Effect.gen(function* () {
  const fake = yield* FakeRuntime
  const processes = yield* FakeProcesses
  const sessionStore = yield* SessionStore.Service
  const first = yield* Ref.get(fake.onStarted)
  const pids = yield* Ref.make(70_000)
  yield* Ref.set(fake.onStarted, (session, launch) =>
    Effect.gen(function* () {
      const reporter = Number(launch?.env.VIBEST_PROCESS_ID)

      if (
        !Number.isInteger(reporter) ||
        reporter === (yield* sessionStore.getSession(SessionId.make(session)))?.process?.id
      )
        return yield* first(session, launch)
      const pid = yield* Ref.updateAndGet(pids, (n) => n + 1)
      yield* processes.trackRunning(pid)
      yield* sessionStore.patchLive(session, { ready: yield* Clock.currentTimeMillis, pid, reporter })
    }),
  )
})
