import { assert, describe } from "@effect/vitest"
import { terminalOf, exitedAt } from "@vibest/core/database/rows"
import { Integration } from "@vibest/core/harness/integration"
import { SessionStore } from "@vibest/core/session/store"
import { FakeProcesses } from "@vibest/testkit/fake-processes"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { until } from "@vibest/testkit/observe"
import { makeRepository, type TestOptions } from "@vibest/testkit/session"
import { runInput, idleSession, sessionWorktree, test } from "@vibest/testkit/sessions-helpers"
import { Deferred, Effect, Fiber, FileSystem, HashMap } from "effect"
import { TestClock } from "effect/testing"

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

  const heldAdmission = () => {
    const reached = Deferred.makeUnsafe<void>()
    const go = Deferred.makeUnsafe<void>()
    const checked = Deferred.makeUnsafe<boolean>()
    const state = { armed: false, owner: "", inserted: false }

    const options: TestOptions = {
      sessionStore: (sessionStore) => ({
        ...sessionStore,
        runByRequest: (...args) =>
          state.armed
            ? Deferred.succeed(reached, undefined).pipe(
                Effect.andThen(Deferred.await(go)),
                Effect.andThen(sessionStore.runByRequest(...args)),
              )
            : sessionStore.runByRequest(...args),
        insertSession: (...args) =>
          sessionStore.insertSession(...args).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                state.inserted = state.armed
              }),
            ),
          ),
        othersLiveInDirectory: (id) =>
          (state.armed && id === state.owner ? Deferred.succeed(checked, state.inserted) : Effect.void).pipe(
            Effect.andThen(sessionStore.othersLiveInDirectory(id)),
          ),
      }),
    }

    return {
      options,
      arm: (owner: string) =>
        Effect.sync(() => {
          state.armed = true
          state.owner = owner
        }),
      reached: Deferred.await(reached),
      release: Deferred.succeed(go, undefined).pipe(Effect.asVoid),
      checkedBeforeRelease: Deferred.await(checked).pipe(
        Effect.as(true),
        Effect.raceFirst(TestClock.withLive(Effect.sleep("1 second")).pipe(Effect.as(false))),
      ),
      sawBorrower: Deferred.await(checked),
    }
  }

  const archiveDuringAdmission = (borrowThroughExited: boolean) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const worktree = yield* sessionWorktree(owner.id)
      let through = owner.id

      if (borrowThroughExited) {
        const mid = yield* owner.sessions.run({ ...(yield* runInput(repo)), worktree: owner.id })
        yield* until(
          owner.sessionStore.getSession(mid.id),
          (w) => !!w && ((w.process?.placedAt ?? null) !== null || exitedAt(w) !== null),
        )
        yield* herdr.runtime.close({ id: (yield* herdr.agent(mid.id))!.terminal })
        yield* owner.sessionStore.endProcess(mid.id, "exited")
        yield* owner.sessionStore.setStatus(mid.id, "unknown")
        through = mid.id
      }

      const held = borrowThroughExited ? heldThroughExited : heldThroughOwner
      yield* held.arm(owner.id)
      const cwd = yield* processes.holdCwd()
      const split = yield* herdr.hold("open")
      const reset = Effect.all([cwd.release(), split.release(), held.release], { discard: true }).pipe(Effect.ignore)
      yield* Effect.gen(function* () {
        const starting = yield* Effect.forkChild(
          owner.sessions.run({ ...(yield* runInput(repo)), worktree: through, request: "borrow" }),
        )

        yield* held.reached
        const archiving = yield* Effect.forkChild(owner.sessions.archive(owner.id))
        yield* TestClock.adjust("30 seconds")
        assert.isFalse(yield* held.checkedBeforeRelease, "archive read the directory's sessions during the admission")
        yield* held.release
        yield* cwd.reached
        yield* cwd.release()
        const archived = (yield* Fiber.join(archiving))!
        assert.isTrue(yield* held.sawBorrower)
        assert.strictEqual(archived.worktree, "kept")
        assert.isTrue(yield* fs.exists(worktree))
        yield* split.release()
        yield* Fiber.join(starting)
      }).pipe(Effect.ensuring(reset))
    })

  const heldThroughOwner = heldAdmission()

  test(
    "an archive waits for a run --worktree admission that holds the directory, then keeps the tree for it",
    archiveDuringAdmission(false),
    heldThroughOwner.options,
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

  const heldThroughExited = heldAdmission()

  test(
    "run --worktree through an exited session holds the same directory, so the owner's archive waits and keeps the tree",
    archiveDuringAdmission(true),
    heldThroughExited.options,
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
