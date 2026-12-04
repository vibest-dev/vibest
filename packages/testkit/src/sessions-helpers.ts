import { it } from "@effect/vitest"
import { executionStateOf, exitedAt, type SessionRow } from "@vibest/core/database/rows"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { sessionEnvelope, unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import type { HarnessId } from "@vibest/schema/session"
import { Clock, Effect, Ref, type Scope } from "effect"
import { SqlClient } from "effect/sql"

import { projectOf } from "./directory.ts"
import { FakeProcesses } from "./fake-processes.ts"
import { FakeRuntime } from "./fake-runtime.ts"
import { PULLING_PI } from "./harnesses.ts"
import { settled, EXECUTIONS, until, writeEnd } from "./observe.ts"
import { sessionFrom, type TestOptions, type TestServices } from "./session.ts"

export const harnessArgv = (argv: ReadonlyArray<string>) =>
  argv[0] === "sh" && argv[1] === "-c" && argv[2]?.includes("VIBEST_CLI") ? argv.slice(4) : argv

export const harnessOf = (argv: ReadonlyArray<string>) => {
  const binary = harnessArgv(argv)[0]

  return binary === "cursor-agent" ? "cursor" : binary
}

export const nextProcess = (id: string) =>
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

export const entryOfProject = (repo: string) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const projectId = yield* projectOf(repo)
    const found = yield* sessionStore.latestRoot(projectId)

    if (found !== undefined) return found.id

    return (yield* sessionStore.startRoot(
      projectId,
      PULLING_PI.id,
      false,
      {
        runtime: RUNTIME,
        target: { id: "test/coord" },
      },
      { agent: "coordinator" },
    )).sessionId
  })

export const taskOf = (repo: string, text = "do it") =>
  Effect.map(entryOfProject(repo), (id) => sessionEnvelope(id, text))

export const runInput = (repo: string, harness: HarnessId = "pi") =>
  Effect.gen(function* () {
    const parentSessionId = yield* entryOfProject(repo)

    return {
      machine: { id: "local" },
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

export const claudeEnd = (reason: string) => ({
  hook_event_name: "ExecutionComplete",
  session_id: "c1",
  reason,
  last_assistant_message: "",
})

export const runWorking = (repo: string, harness: HarnessId = "pi") =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    yield* (yield* FakeRuntime).seedAgent("test/coord")
    const { id } = yield* sessions.run(yield* runInput(repo, harness))

    yield* until(
      sessionStore.getSession(id),
      (w) => !!w && ((w.process?.placedAt ?? null) !== null || exitedAt(w) !== null),
    )
    yield* sessions.check(id)
    yield* settled
    const row = (yield* sessionStore.getSession(id))!

    return { id, row, sessions, sessionStore, inboxStore, entryId: yield* entryOfProject(repo) }
  })

export const idleSession = (repo: string) =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const w = yield* runWorking(repo, "pi")
    yield* herdr.endExecution(w.id)
    const open = yield* w.sessionStore.openExecution(w.id)
    yield* writeEnd(w.id, "pi", { text: "status: completed", ...(open !== undefined && { execution: open }) })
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

export const RUN_HEAVY_TEST_TIMEOUT = 90_000

export const slowTest = <E>(
  name: string,
  program: Effect.Effect<void, E, TestServices | Scope.Scope>,
  options?: TestOptions,
) => it.effect(name, () => program.pipe(Effect.provide(sessionFrom(options))), { timeout: RUN_HEAVY_TEST_TIMEOUT })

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

export const sqlNotices = (sessionId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const rows = yield* sql<{
      message: string
    }>`SELECT m.content AS message FROM inbox m WHERE m.sender_type = 'vibest' AND m.about_session_id = ${sessionId} ORDER BY m.id`.pipe(
      Effect.orDie,
    )

    return rows.map((r) => unwrapped(r.message))
  })

export const limited = { window: "5h", percent: 100, status: "limited" as const, resetTime: null }

export const readyCandidates = Effect.gen(function* () {
  const fake = yield* FakeRuntime
  const processes = yield* FakeProcesses
  const sessionStore = yield* SessionStore.Service
  const first = yield* Ref.get(fake.onStarted)
  const pids = yield* Ref.make(70_000)
  yield* Ref.set(fake.onStarted, (session, launch) =>
    Effect.gen(function* () {
      const reporter = Number(launch?.env.VIBEST_PROCESS)

      if (!Number.isInteger(reporter) || reporter === (yield* sessionStore.getSession(session))?.process?.id)
        return yield* first(session, launch)
      const pid = yield* Ref.updateAndGet(pids, (n) => n + 1)
      yield* processes.trackRunning(pid)
      yield* sessionStore.patchLive(session, { ready: yield* Clock.currentTimeMillis, pid, reporter })
    }),
  )
})
