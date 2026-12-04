import { assert, describe, it } from "@effect/vitest"
import { exitedAt } from "@vibest/core/database/rows"
import { Session } from "@vibest/core/session"
import { noticeEnvelope } from "@vibest/core/session/replies"
import type { RemoteSessionSync } from "@vibest/protocol/payloads"
import { randomId } from "@vibest/schema/id"
import type { HarnessId } from "@vibest/schema/session"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { FakeGit, until } from "@vibest/testkit/fakes"
import { COMMIT, REMOTE, REPOSITORY, repoStack, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { readyCandidates } from "@vibest/testkit/sessions-helpers"
import { Cause, Effect, Exit, Fiber, FileSystem } from "effect"
import { SqlClient } from "effect/sql"

const real = { sessions: <S>(s: S) => s, hooked: ["pi"] } as const

const inbox = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql<{
        content: string
        status: string
        transferId: string | null
      }>`SELECT content, status, transfer_id FROM inbox WHERE recipient_session_id = ${id} ORDER BY id`,
  )

const ended = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ endedAt: number | null }>`SELECT ended_at FROM session WHERE id = ${id}`,
  )

const runPayload = (prompt: string, extra: { readonly machine?: string; readonly request?: string } = {}) => ({
  payload: { agent: "general", runtime: "herdr", harness: "pi", prompt, callerEnv: {}, ...extra },
})

const placed = <E, R>(
  read: Effect.Effect<{ readonly process: { readonly placedAt: number | null } | null } | undefined, E, R>,
) => until(read, (s) => s?.process?.placedAt != null)

const handoff = (id: string, input: Parameters<Session.Interface["handoff"]>[1]) =>
  Effect.flatMap(Session.Service, (sessions) => sessions.handoff(id, input, { type: "user" }))

const stacks = Effect.gen(function* () {
  const machines = yield* twoMachines({ a: real, b: real })
  yield* machines.a.run(readyCandidates)
  yield* machines.b.run(readyCandidates)

  return machines
})

describe("handoff between machines", () => {
  it.effect("moving a session takes its pending input along once and settles it on A", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* stacks
      const ran = yield* asEntry(a.raw["server.session"]["session.run"](runPayload("FIRST-TASK")))
      yield* placed(a.db.session.getSession(ran.id))
      yield* asEntry(
        a.raw["server.session"]["session.send"]({ params: { id: ran.id }, payload: { message: "PENDING-MARKER" } }),
      )

      const marker = <R extends { readonly content: string }>(rows: ReadonlyArray<R>) =>
        rows.find((r) => r.content.includes("PENDING-MARKER"))

      assert.strictEqual(marker(yield* a.run(inbox(ran.id)))?.status, "pending")

      yield* a.run(handoff(ran.id, { machine: "mb" }))

      assert.strictEqual((yield* a.db.session.getSession(ran.id))?.choice.machine, "mb")
      assert.strictEqual(marker(yield* a.run(inbox(ran.id)))?.status, "dropped")
      const onB = yield* b.run(inbox(ran.id))
      assert.lengthOf(onB, 2)
      assert.include(onB[0]!.content, "is handed over to you")
      assert.include(onB[1]!.content, "PENDING-MARKER")
      assert.isTrue(onB.every((row) => row.transferId !== null))
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("coming back from B does not run the first task again and carries what B reported", () =>
    Effect.gen(function* () {
      const { a, b, asEntry, entryId } = yield* stacks
      const ran = yield* asEntry(a.raw["server.session"]["session.run"](runPayload("FIRST-TASK", { machine: "mb" })))
      yield* placed(b.db.session.getSession(ran.id))
      yield* b.db.remote.sendToLinkedRemote(ran.id, entryId, "DECISION-ON-B")
      yield* until(a.run(inbox(entryId)), (rows) => rows.some((r) => r.content.includes("DECISION-ON-B")))

      yield* a.run(handoff(ran.id, { machine: "local" }))

      const rows = yield* a.run(inbox(ran.id))
      assert.strictEqual(rows[0]?.status, "dropped", "the first task was handed to mb")
      assert.include(rows[1]?.content, "DECISION-ON-B")
      const sent = yield* a.run(Effect.flatMap(FakeRuntime, (rt) => rt.callsTo("send")))
      assert.isFalse(
        sent.some((call) => call.text?.includes("FIRST-TASK") === true && !call.text.includes("is handed over to you")),
        "the first task is not delivered again on its own",
      )
      const replica = (yield* b.db.session.getSession(ran.id))!
      assert.notStrictEqual(replica.choice.machine, "")
      assert.deepStrictEqual(yield* b.run(ended(ran.id)), [{ endedAt: null }], "B keeps the retired copy")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a retried run answers the session as A has it now and never pushes a refused one again", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* stacks
      const request = randomId()
      const first = runPayload("RETRIED", { machine: "mb", request })
      const ran = yield* asEntry(a.raw["server.session"]["session.run"](first))
      yield* placed(b.db.session.getSession(ran.id))
      yield* a.run(handoff(ran.id, { machine: "local" }))

      const again = yield* asEntry(a.raw["server.session"]["session.run"](first))
      assert.strictEqual(again.id, ran.id)
      assert.isUndefined(again.machine)
      assert.deepStrictEqual(yield* a.run(ended(ran.id)), [{ endedAt: null }])

      const missing = "2222222222222222222222222222222222222222"
      yield* a.run(
        Effect.flatMap(FakeGit, (git) =>
          git.update(a.directory, { ...REPOSITORY, head: missing, commits: [COMMIT, missing] }),
        ),
      )
      const refusedRun = runPayload("REFUSED", { machine: "mb", request: randomId() })
      const refused = yield* asEntry(a.raw["server.session"]["session.run"](refusedRun))
      assert.include(refused.notes?.[0]?.message, "does not have")
      yield* b.run(
        Effect.flatMap(FakeGit, (git) => git.update(b.directory, { ...REPOSITORY, commits: [COMMIT, missing] })),
      )
      yield* asEntry(a.raw["server.session"]["session.run"](refusedRun))
      assert.isUndefined(yield* b.db.session.getSession(refused.id))
      assert.isTrue((yield* a.db.session.away(refused.id))?.refused)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("moving a local session pins the commit of its own worktree", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* stacks
      const worktreeHead = "1111111111111111111111111111111111111111"
      const ran = yield* asEntry(a.raw["server.session"]["session.run"](runPayload("PINNED")))
      yield* placed(a.db.session.getSession(ran.id))
      const directory = (yield* a.db.session.sessionDirectory(ran.id))!
      yield* a.run(Effect.flatMap(FakeGit, (git) => git.checkout(directory, { head: worktreeHead })))
      yield* b.run(
        Effect.flatMap(FakeGit, (git) => git.update(b.directory, { ...REPOSITORY, commits: [COMMIT, worktreeHead] })),
      )

      yield* a.run(handoff(ran.id, { machine: "mb" }))

      assert.strictEqual((yield* a.db.session.away(ran.id))?.start.commit, worktreeHead)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a refused move here changes nothing and leaves no worktree behind", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* stacks
      const ran = yield* asEntry(a.raw["server.session"]["session.run"](runPayload("STAYS", { machine: "mb" })))
      yield* placed(b.db.session.getSession(ran.id))
      const fs = yield* FileSystem.FileSystem
      const worktrees = fs.readDirectory(a.layout.worktrees, { recursive: true }).pipe(Effect.orElseSucceed(() => []))
      const before = yield* worktrees

      for (let i = 0; i < 2; i++) {
        const exit = yield* Effect.exit(
          a.run(handoff(ran.id, { machine: "local", harness: "unknown-harness" as HarnessId })),
        )

        assert.isTrue(Exit.isFailure(exit))
        assert.strictEqual(yield* a.db.session.sessionDirectory(ran.id), "")
        assert.strictEqual((yield* a.db.session.getSession(ran.id))?.choice.machine, "mb")
      }

      assert.deepStrictEqual(yield* worktrees, before)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})

describe("remote.sessionSync on the receiving machine", () => {
  const sync = (
    b: Effect.Success<ReturnType<typeof repoStack>>,
    call: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>,
    session: string,
    extra: Partial<RemoteSessionSync>,
  ) =>
    call(
      b.raw["server.remote"]["remote.sessionSync"]({
        payload: {
          session,
          agent: "general",
          name: "x",
          harness: "pi",
          runtime: "herdr",
          start: { repository: REMOTE, commit: COMMIT },
          inputs: [],
          ...extra,
        },
      }),
    )

  it.effect("preparing a handoff creates and starts nothing and answers the same when repeated", () =>
    Effect.gen(function* () {
      const b = yield* repoStack(undefined, real)
      const call = yield* b.as(randomId(), "aproj")
      const id = `ses_${randomId().slice(0, 26)}`
      const first = yield* sync(b, call, id, { handoff: { harness: "pi" } })
      assert.isUndefined(first.refused)
      assert.strictEqual(first.choice?.harness, "pi")
      assert.deepStrictEqual(yield* sync(b, call, id, { handoff: { harness: "pi" } }), first)
      assert.isUndefined(yield* b.db.session.getSession(id))
      assert.deepStrictEqual(yield* b.run(inbox(id)), [])
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a retired copy stays, is left out of listings and comes back for a later sync from its origin", () =>
    Effect.gen(function* () {
      const b = yield* repoStack(undefined, real)
      yield* b.run(readyCandidates)
      const remote = randomId()
      const call = yield* b.as(remote, "aproj")
      const id = `ses_${randomId().slice(0, 26)}`
      const ran = yield* sync(b, call, id, { inputs: [{ key: `${remote}:${id}:1`, content: "do it" }] })
      assert.isUndefined(ran.refused)
      yield* placed(b.db.session.getSession(id))

      assert.deepStrictEqual(yield* sync(b, call, id, { retired: true }), {})
      const retired = (yield* b.db.session.getSession(id))!
      assert.strictEqual(retired.choice.machine, `a-${remote.slice(0, 4)}`)
      assert.strictEqual(retired.process?.endReason, "handoff")
      assert.deepStrictEqual(yield* b.run(ended(id)), [{ endedAt: null }])
      assert.deepStrictEqual((yield* call(b.raw["server.session"]["session.list"]({ query: {} }))).sessions, [])

      const prepared = yield* sync(b, call, id, { handoff: { harness: "pi" } })
      assert.isUndefined(prepared.refused)

      const back = yield* sync(b, call, id, {
        wait: true,
        inputs: [{ key: `${remote}:${id}:2`, content: noticeEnvelope("HANDED-BACK") }],
      })

      assert.isUndefined(back.refused)
      const active = (yield* b.db.session.getSession(id))!
      assert.strictEqual(active.choice.machine, "")
      assert.isNull(active.process?.endedAt)
      assert.notStrictEqual(active.process?.id, retired.process?.id)
      assert.notStrictEqual(yield* b.db.session.sessionDirectory(id), "")
      const rows = yield* b.run(inbox(id))
      assert.include(rows.at(-1)?.content, "HANDED-BACK")
      assert.strictEqual(rows.at(-1)?.transferId, `${remote}:${id}:2`)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a handoff mb does not start leaves the session on its live local carrier", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* stacks
      const ran = yield* asEntry(a.raw["server.session"]["session.run"](runPayload("STAYS")))
      yield* placed(a.db.session.getSession(ran.id))
      const before = (yield* a.db.session.getSession(ran.id))!
      const held = yield* b.run(Effect.flatMap(FakeRuntime, (rt) => rt.hold("open")))
      const handing = yield* Effect.forkChild(a.run(handoff(ran.id, { machine: "mb" })))
      yield* held.reached
      yield* held.release("failed")
      const exit = yield* Fiber.await(handing)

      assert.isTrue(Exit.isFailure(exit))
      assert.include(String(Exit.isFailure(exit) && Cause.squash(exit.cause)), "did not start")
      const after = (yield* a.db.session.getSession(ran.id))!
      assert.strictEqual(after.choice.machine, "")
      assert.strictEqual(after.process?.id, before.process?.id)
      assert.isNull(exitedAt(after))
      assert.isTrue(
        (yield* a.run(inbox(ran.id))).every(
          (row) => !row.content.includes("is handed over to you") || row.status === "dropped",
        ),
      )
      assert.notStrictEqual((yield* b.db.session.getSession(ran.id))?.choice.machine, "", "mb retired its copy")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
