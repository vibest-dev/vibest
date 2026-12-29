import { assert, describe, it } from "@effect/vitest"
import { App } from "@vibest/core/app"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { databaseWithBusAndSql, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { harnessesLayer, PI, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { RemoteStore } from "@vibest/core/remote/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Processes } from "@vibest/core/runtime/processes"
import { SessionLocks } from "@vibest/core/session/locks"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { Update } from "@vibest/core/session/update"
import { Environment } from "@vibest/schema/environment"
import { SessionId } from "@vibest/schema/id"
import { PROTOCOL } from "@vibest/schema/version"
import { Clock, Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const ROOT = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")
const CHILD = SessionId.make("ses_bbbbbbbbbbbb0000000000000B")
const REMOTE_CHILD = SessionId.make("ses_cccccccccccc0000000000000C")
const PEER = Environment.Id.make("11111111-1111-4111-8111-111111111111")

class Reopened extends Context.Service<Reopened, Array<string>>()("@vibest/Reopened") {}

const layer = Update.layer.pipe(
  Layer.provideMerge(
    Layer.effect(
      Dispatch.Service,
      Effect.map(Reopened, (reopened) =>
        Dispatch.Service.of({
          run: () => Effect.die("unused"),
          handoff: () => Effect.die("unused"),
          reopen: (id) => Effect.sync(() => void reopened.push(id)),
        }),
      ),
    ),
  ),
  Layer.provideMerge(Layer.sync(Reopened, () => [])),
  Layer.provideMerge(SessionLocks.layer.pipe(Layer.provide(Drain.layer))),
  Layer.provideMerge(
    Layer.effect(
      Processes.Service,
      Effect.map(FakeProcesses, (f) => f.processes),
    ),
  ),
  Layer.provideMerge(FakeProcesses.layer),
  Layer.provideMerge(harnessesLayer([PI, PULLING_PI])),
  Layer.provideMerge(Layer.succeed(App.Service, { version: "9.9.9" })),
  Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
)

describe("Update.restart", () => {
  it.effect(
    "tells only the sessions it interrupts to continue, a root session or a child of another environment; an idle one is opened again without a message",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service
        const project = yield* projectOf("update")
        yield* store.insertSession(session(ROOT, { harnessId: PULLING_PI.id, harnessSessionId: "conv-root" }), project)
        yield* store.insertSession(
          session(CHILD, { harnessId: PULLING_PI.id, harnessSessionId: "conv-child" }),
          project,
          {
            parentSessionId: ROOT,
          },
        )
        yield* (yield* RemoteStore.Service).noteRemote({ id: PEER, name: "peer", callsMe: "" })
        yield* store.insertSession(
          session(REMOTE_CHILD, { harnessId: PULLING_PI.id, harnessSessionId: "conv-remote" }),
          project,
          { origin: { environmentId: PEER, projectId: "p" } },
        )

        for (const [id, pid] of [
          [ROOT, 101],
          [CHILD, 102],
          [REMOTE_CHILD, 103],
        ] as const) {
          yield* store.noteConversation(id, `conv-${pid}`)
          yield* store.patchLive(id, { pid })
        }

        for (const id of [ROOT, REMOTE_CHILD]) yield* store.startExecution(id, 1)

        yield* (yield* Update.Service).restart([ROOT, CHILD, REMOTE_CHILD], undefined)

        const ended = Effect.forEach([ROOT, CHILD, REMOTE_CHILD], (id) =>
          store.getSession(id).pipe(Effect.map((row) => row?.process?.endReason === "restart")),
        ).pipe(Effect.tap(() => Effect.yieldNow))

        yield* Effect.repeat(ended, { until: (all) => all.every(Boolean) })

        const sql = yield* SqlClient.SqlClient

        const sent = yield* sql<{
          recipient: string
          text: string
        }>`SELECT recipient_session_id AS recipient, text FROM inbox ORDER BY id`

        assert.deepStrictEqual(
          sent,
          [ROOT, REMOTE_CHILD].map((recipient) => ({
            recipient,
            text: noticeEnvelope(Update.continueText("9.9.9")),
          })),
        )
        assert.deepStrictEqual(yield* Reopened, [CHILD])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("restarting and reopening an idle session leaves active_at at its last turn", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const project = yield* projectOf("update-idle")
      yield* TestClock.setTime(1_000)
      yield* store.insertSession(
        session(CHILD, { harnessId: PULLING_PI.id, harnessSessionId: "conv-child", createdAt: 1_000 }),
        project,
      )
      yield* store.patchLive(CHILD, { pid: 102 })

      yield* TestClock.adjust("1 minute")
      const turnAt = yield* Clock.currentTimeMillis
      const { execution } = yield* store.startExecution(CHILD, turnAt)
      yield* store.closeExecution(CHILD, execution, "completed")
      assert.strictEqual((yield* store.getSession(CHILD))?.lastActiveAt, turnAt)

      yield* TestClock.adjust("5 minutes")
      const reopenedAt = yield* Clock.currentTimeMillis
      yield* (yield* Update.Service).restart([CHILD], undefined)

      const restarted = store.getSession(CHILD).pipe(
        Effect.map((row) => row?.process?.endReason === "restart"),
        Effect.tap(() => Effect.yieldNow),
      )

      yield* Effect.repeat(restarted, { until: (done) => done })

      yield* store.startProcess(CHILD, { harness: PULLING_PI.id, runtime: "herdr", resume: "conv-child" })
      yield* store.placeProcess(CHILD, { id: "w1:p2" })
      yield* store.noteIntegration(CHILD, { version: "9.9.9", protocol: PROTOCOL })
      yield* store.patchLive(CHILD, { pid: 202, ready: reopenedAt })
      yield* store.patchLive(CHILD, { pid: 203 })

      const afterRestart = yield* store.getSession(CHILD)
      assert.strictEqual(afterRestart?.process?.readyAt, reopenedAt)
      assert.strictEqual(afterRestart?.lastActiveAt, turnAt)

      yield* TestClock.adjust("1 minute")
      const nextTurnAt = yield* Clock.currentTimeMillis
      const next = yield* store.startExecution(CHILD, nextTurnAt)
      yield* store.closeExecution(CHILD, next.execution, "completed")
      assert.strictEqual((yield* store.getSession(CHILD))?.lastActiveAt, nextTurnAt)

      yield* store.stopProcess(CHILD, { type: "plugin", plugin: "vibest.idle-stop" })
      yield* TestClock.adjust("2 hours")
      const manualAt = yield* Clock.currentTimeMillis
      yield* store.startRoot(
        project,
        PULLING_PI.id,
        { runtime: "herdr", target: { id: "w1:p3" } },
        { agent: "general", targetSessionId: CHILD },
      )
      assert.strictEqual((yield* store.getSession(CHILD))?.lastActiveAt, manualAt)
    }).pipe(Effect.provide(layer)),
  )
})

describe("Update.outdated", () => {
  it.effect("lists agents on an old integration; with all, every live agent and why one cannot restart in place", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const project = yield* projectOf("update")

      for (const [id, harnessId, version] of [
        [ROOT, PULLING_PI.id, "9.9.8"],
        [CHILD, PULLING_PI.id, "9.9.9"],
        [REMOTE_CHILD, PI.id, undefined],
      ] as const) {
        yield* store.insertSession(session(id, { harnessId, harnessSessionId: `conv-${id}` }), project)
        yield* store.patchLive(id, { pid: 101 })

        if (version !== undefined) yield* store.noteIntegration(id, { version, protocol: PROTOCOL })
      }

      const update = yield* Update.Service

      const listed = (all: boolean) =>
        Effect.map(update.outdated(all), (rows) =>
          rows.map((row) => [row.sessionId, row.blocked === null] as const).sort(([a], [b]) => a.localeCompare(b)),
        )

      assert.deepStrictEqual(yield* listed(false), [[ROOT, true]])
      assert.deepStrictEqual(yield* listed(true), [
        [ROOT, true],
        [CHILD, true],
        [REMOTE_CHILD, false],
      ])
    }).pipe(Effect.provide(layer)),
  )
})
