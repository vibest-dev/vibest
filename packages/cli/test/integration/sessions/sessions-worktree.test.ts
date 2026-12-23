import { assert, describe } from "@effect/vitest"
import { type TestOptions } from "@vibest/cli/fakes/session"
import { runInput, idleSession, sessionWorktree, test } from "@vibest/cli/fakes/sessions-helpers"
import { terminalOf, exitedAt } from "@vibest/core/database/rows"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { directoryLock } from "@vibest/core/session/locks"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Deferred, Effect, Exit, Fiber, FileSystem, HashMap } from "effect"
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
    const contended = Deferred.makeUnsafe<void>()
    const state = { armed: false, watched: "" }
    const holders = new Map<string, number>()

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
      }),
      sessionLocks: (locks) => ({
        ...locks,
        withLock: (key) => (effect) =>
          Effect.suspend(() => {
            if (state.armed && key === state.watched && (holders.get(key) ?? 0) > 0)
              Deferred.doneUnsafe(contended, Exit.void)

            return locks.withLock(key)(
              Effect.sync(() => holders.set(key, (holders.get(key) ?? 0) + 1)).pipe(
                Effect.andThen(effect),
                Effect.ensuring(Effect.sync(() => holders.set(key, holders.get(key)! - 1))),
              ),
            )
          }),
      }),
    }

    return {
      options,
      arm: (directory: string) =>
        Effect.sync(() => {
          state.armed = true
          state.watched = directoryLock(directory)
        }),
      reached: Deferred.await(reached),
      release: Deferred.succeed(go, undefined).pipe(Effect.asVoid),
      contended: Deferred.await(contended).pipe(Effect.timeout("5 seconds"), TestClock.withLive),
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
          owner.sessionStore.getSession(mid.sessionId),
          (w) => !!w && ((w.process?.placedAt ?? null) !== null || exitedAt(w) !== null),
        )
        yield* herdr.runtime.close({ id: (yield* herdr.agent(mid.sessionId))!.terminal })
        yield* owner.sessionStore.endProcess(mid.sessionId, "exited")
        yield* owner.sessionStore.setStatus(mid.sessionId, "unknown")
        through = mid.sessionId
      }

      const held = borrowThroughExited ? heldThroughExited : heldThroughOwner
      yield* held.arm((yield* owner.sessionStore.sessionDirectory(owner.id))!)
      yield* processes.setTree((yield* owner.sessionStore.getSession(owner.id))!.process!.pid!, undefined)
      const cwd = yield* processes.holdCwd()
      const split = yield* herdr.hold("open")
      const reset = Effect.all([cwd.release(), split.release(), held.release], { discard: true }).pipe(Effect.ignore)
      yield* Effect.gen(function* () {
        const starting = yield* Effect.forkChild(
          owner.sessions.run({ ...(yield* runInput(repo)), worktree: through, request: "borrow" }),
        )

        yield* held.reached
        const archiving = yield* Effect.forkChild(owner.sessions.archive(owner.id))
        yield* held.contended
        yield* held.release
        yield* cwd.reached
        yield* cwd.release()
        const archived = (yield* Fiber.join(archiving))!
        const borrower = (yield* sessionsInDirectory(owner.id)).find((s) => exitedAt(s) === null)!
        assert.include(archived.reasons.join("\n"), borrower.id)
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
        assert.include(archived.reasons.join("\n"), admitted.sessionId)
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

      const { sessionId: id } = yield* owner.sessions.run({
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
      const reporter = Number(opens.at(-1)!.env.VIBEST_PROCESS_ID)
      yield* until(
        owner.sessionStore.getSession(id),
        (w) => w !== undefined && exitedAt(w) === null && terminalOf(w) !== null,
      )
      assert.strictEqual(yield* owner.sessionStore.currentProcessId(id), reporter)
      assert.deepStrictEqual(yield* (yield* Integration.Service).ready(id, 4242, undefined, reporter), {
        processId: reporter,
      })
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
    "run --split is refused when the runtime has no split, naming what works instead",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const owner = yield* idleSession(repo)
      const refused = yield* Effect.flip(owner.sessions.run({ ...(yield* runInput(repo)), split: owner.id }))
      assert.strictEqual(refused._tag, "Forbidden")
      assert.strictEqual(
        refused.message,
        `--split ${owner.id}: herdr has no split; leave --split out, or use --worktree ${owner.id} to share its directory`,
      )
    }),
    { splits: false },
  )
})
