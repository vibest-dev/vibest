import { assert, describe } from "@effect/vitest"
import { terminalOf, exitedAt } from "@vibest/core/database/rows"
import { Integration } from "@vibest/core/harness/integration"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { makeRepository, type TestOptions } from "@vibest/testkit/session"
import { runInput, idleSession, sessionWorktree, test } from "@vibest/testkit/sessions-helpers"
import { Deferred, Effect, Fiber, FileSystem, HashMap } from "effect"
import { TestClock } from "effect/testing"

import { FakeProcesses } from "../../core/fakes/fake-processes.ts"
import { until } from "../../core/fakes/observe.ts"

describe.concurrent("Session", () => {
  const sessionsInDirectory = (ownerId: string) =>
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const directory = yield* sessionStore.sessionDirectory(ownerId)

      return yield* Effect.filter(
        (yield* sessionStore.listSessions({ stopped: true })).filter((s) => s.id !== ownerId),
        (s) => sessionStore.sessionDirectory(s.id).pipe(Effect.map((d) => d === directory)),
      )
    })

  const parkedInsert = () => {
    const reached = Deferred.makeUnsafe<void>()
    const go = Deferred.makeUnsafe<void>()
    const state = { armed: false }

    const options: TestOptions = {
      sessionStore: (sessionStore) => ({
        ...sessionStore,
        insertSession: (...args) =>
          state.armed
            ? Deferred.succeed(reached, undefined).pipe(
                Effect.andThen(Deferred.await(go)),
                Effect.andThen(sessionStore.insertSession(...args)),
              )
            : sessionStore.insertSession(...args),
      }),
    }

    return {
      options,
      arm: Effect.sync(() => {
        state.armed = true
      }),
      reached: Deferred.await(reached),
      release: Deferred.succeed(go, undefined).pipe(Effect.asVoid),
    }
  }

  const parked = parkedInsert()

  test(
    "owner archive cannot delete a clean worktree while run --worktree is admitted",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const worktree = yield* sessionWorktree(owner.id)
      yield* parked.arm
      const cwd = yield* processes.holdCwd()
      const split = yield* herdr.hold("open")
      const reset = Effect.all([cwd.release(), split.release(), parked.release], { discard: true }).pipe(Effect.ignore)
      yield* Effect.gen(function* () {
        const starting = yield* Effect.forkChild(owner.sessions.run({ ...(yield* runInput(repo)), worktree: owner.id }))

        yield* parked.reached
        const archiving = yield* Effect.forkChild(owner.sessions.archive(owner.id))

        const listed = yield* Effect.race(
          cwd.reached.pipe(Effect.as(true)),
          TestClock.withLive(Effect.sleep("2 seconds")).pipe(Effect.as(false)),
        )

        if (listed) {
          yield* parked.release
          yield* until(sessionsInDirectory(owner.id), (rows) => rows.length === 1)
          yield* cwd.release()
          const archived = (yield* Fiber.join(archiving))!
          const exists = yield* fs.exists(worktree)
          assert.fail(
            "archive listed no borrower then removed the tree after admit: worktree=" +
              archived.worktree +
              " exists=" +
              String(exists),
          )
        }

        assert.isUndefined(archiving.pollUnsafe())
        yield* parked.release
        yield* until(sessionsInDirectory(owner.id), (rows) => rows.length === 1)
        yield* cwd.release()
        const archived = (yield* Fiber.join(archiving))!
        assert.strictEqual(archived.worktree, "kept")
        assert.include(archived.reasons.join("\n"), (yield* sessionsInDirectory(owner.id))[0]!.id)
        assert.isTrue(yield* fs.exists(worktree))
        yield* split.release()
        yield* Fiber.join(starting)
      }).pipe(Effect.ensuring(reset))
    }),
    parked.options,
  )

  test(
    "a borrower admitted before archive keeps the clean worktree while its launch is still in herdr",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const worktree = yield* sessionWorktree(owner.id)
      const split = yield* herdr.hold("open")
      yield* Effect.gen(function* () {
        const starting = yield* Effect.forkChild(owner.sessions.run({ ...(yield* runInput(repo)), worktree: owner.id }))

        yield* split.reached
        const admitted = yield* Fiber.join(starting)
        const archiving = yield* Effect.forkChild(owner.sessions.archive(owner.id))
        yield* until(
          Effect.sync(() => archiving.pollUnsafe()),
          (exit) => exit !== undefined,
        )
        const archived = (yield* Fiber.join(archiving))!
        assert.strictEqual(archived.worktree, "kept")
        assert.include(archived.reasons.join("\n"), admitted.id)
        assert.isTrue(yield* fs.exists(worktree))
      }).pipe(Effect.ensuring(split.release().pipe(Effect.ignore)))
      yield* until(
        owner.sessionStore.getSession((yield* sessionsInDirectory(owner.id))[0]!.id),
        (w) => !!w && ((w.process?.placedAt ?? null) !== null || exitedAt(w) !== null),
      )
    }),
  )

  const parkedAtInsert = parkedInsert()

  test(
    "run --worktree of an exited session takes the directory's lock, so another archive cannot delete the tree",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const worktree = yield* sessionWorktree(owner.id)
      const mid = yield* owner.sessions.run({ ...(yield* runInput(repo)), worktree: owner.id })
      yield* until(
        owner.sessionStore.getSession(mid.id),
        (w) => !!w && ((w.process?.placedAt ?? null) !== null || exitedAt(w) !== null),
      )
      const midPane = (yield* herdr.agent(mid.id))!.terminal
      yield* herdr.runtime.close({ id: midPane })
      yield* owner.sessionStore.endProcess(mid.id, "exited")
      yield* owner.sessionStore.setStatus(mid.id, "unknown")
      yield* parkedAtInsert.arm
      const cwd = yield* processes.holdCwd()
      const split = yield* herdr.hold("open")

      const reset = Effect.all([cwd.release(), split.release(), parkedAtInsert.release], { discard: true }).pipe(
        Effect.ignore,
      )

      yield* Effect.gen(function* () {
        const starting = yield* Effect.forkChild(owner.sessions.run({ ...(yield* runInput(repo)), worktree: mid.id }))
        yield* parkedAtInsert.reached
        const archiving = yield* Effect.forkChild(owner.sessions.archive(owner.id))

        const listed = yield* Effect.race(
          cwd.reached.pipe(Effect.as(true)),
          TestClock.withLive(Effect.sleep("2 seconds")).pipe(Effect.as(false)),
        )

        if (listed) {
          yield* parkedAtInsert.release
          yield* until(sessionsInDirectory(owner.id), (rows) =>
            rows.some((s) => s.id !== mid.id && exitedAt(s) === null),
          )
          yield* cwd.release()
          const archived = (yield* Fiber.join(archiving))!
          assert.fail("owner archive listed before the join insert and removed the tree: worktree=" + archived.worktree)
        }

        yield* parkedAtInsert.release
        yield* until(sessionsInDirectory(owner.id), (rows) => rows.some((s) => s.id !== mid.id))
        yield* cwd.release()
        const archived = (yield* Fiber.join(archiving))!
        assert.strictEqual(archived.worktree, "kept")
        assert.isTrue(yield* fs.exists(worktree))
        yield* split.release()
        yield* Fiber.join(starting)
      }).pipe(Effect.ensuring(reset))
    }),
    parkedAtInsert.options,
  )

  test(
    "a failed --worktree --split launch closes only the new pane and leaves the owner's pane and worktree",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const worktree = yield* sessionWorktree(owner.id)
      const ownerPane = (yield* herdr.agent(owner.id))!.terminal
      const closesBefore = (yield* herdr.callsTo("close")).map((c) => c.terminal)
      const created = (yield* herdr.callsTo("open")).length

      const held = yield* herdr.hold("open")

      const { id } = yield* owner.sessions.run({
        ...(yield* runInput(repo, "claude")),
        worktree: owner.id,
        split: owner.id,
      })

      yield* held.reached
      yield* held.release("failed")
      yield* until(owner.sessionStore.getSession(id), (w) => !!w && exitedAt(w) !== null)

      const newCloses = (yield* herdr.callsTo("close"))
        .map((c) => c.terminal)
        .filter((pane) => !closesBefore.includes(pane))

      assert.deepStrictEqual(newCloses, [])
      assert.isTrue(HashMap.has(yield* herdr.panes, ownerPane))
      assert.isTrue(yield* fs.exists(worktree))
      assert.strictEqual((yield* herdr.callsTo("open")).length, created + 1)
      assert.strictEqual(
        yield* owner.sessionStore.sessionDirectory(id),
        yield* owner.sessionStore.sessionDirectory(owner.id),
      )
      yield* owner.sessions.send(id, "start again")
      const opens = yield* until(herdr.callsTo("open"), (calls) => calls.length === created + 2)
      const reporter = Number(opens.at(-1)!.env.VIBEST_PROCESS)
      yield* until(
        owner.sessionStore.getSession(id),
        (w) => w !== undefined && exitedAt(w) === null && terminalOf(w) !== null,
      )
      assert.strictEqual(yield* owner.sessionStore.currentProcessId(id), reporter)
      assert.strictEqual(yield* (yield* Integration.Service).ready(id, 4242, undefined, reporter), reporter)
    }),
  )

  test(
    "run --worktree and --split refuse a session that is not there or was archived",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const input = yield* runInput(repo)
      const missing = yield* Effect.flip(owner.sessions.run({ ...input, worktree: "ses_missing" }))
      assert.include(missing.message, "--worktree ses_missing: no session ses_missing")
      const missingSplit = yield* Effect.flip(owner.sessions.run({ ...input, split: "ses_missing" }))
      assert.include(missingSplit.message, "--split ses_missing: no session ses_missing")
      yield* owner.sessions.archive(owner.id)
      const archived = yield* Effect.flip(owner.sessions.run({ ...input, worktree: owner.id }))
      assert.include(archived.message, `--worktree ${owner.id}: it was archived`)
      const archivedSplit = yield* Effect.flip(owner.sessions.run({ ...input, split: owner.id }))
      assert.include(archivedSplit.message, `--split ${owner.id}: it was archived`)
    }),
  )

  test(
    "run --split is refused when the runtime has no split",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const refused = yield* Effect.flip(owner.sessions.run({ ...(yield* runInput(repo)), split: owner.id }))
      assert.include(refused.message, `--split ${owner.id}: herdr has no split`)
    }),
    { splits: false },
  )
})
