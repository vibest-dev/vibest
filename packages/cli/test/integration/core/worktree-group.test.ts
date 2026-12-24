import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { scriptedLeaves, testLayer, type TestOptions, type TestServices } from "@vibest/cli/fakes/session"
import { type NewSession, exitedAt, executionStateOf } from "@vibest/core/database/rows"
import { session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { sameWorktreeBucket } from "@vibest/core/paths"
import { Session as CoreSession } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { repositoryDirectoryName } from "@vibest/core/worktree"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Layout } from "@vibest/schema/layout"
import { Session, type HarnessId } from "@vibest/schema/session"
import { interruptOnceReady } from "@vibest/util/fakes/interrupt-at"
import { Deferred, Effect, Exit, Fiber, FileSystem, Path, Scheduler, type Scope } from "effect"

const runInput = (repo: string, harness: HarnessId = "pi") =>
  Effect.map(
    projectOf(repo),
    (projectId) =>
      ({
        machine: { id: "local" },
        agent: "general",
        root: repo,
        parentSessionId: "creator",
        projectId,
        name: "task",
        prompt: "do it",
        harness,
        runtime: "herdr",
      }) as const,
  )

const test = <E>(
  name: string,
  program: Effect.Effect<void, E, TestServices | Scope.Scope>,
  options: (() => TestOptions) | undefined = undefined,
) => it.effect(name, () => program.pipe(Effect.provide(testLayer(options?.()))))

const storedRow = (
  id: string,
  patch: Partial<Omit<NewSession, "projectId" | "id">> = {},
): Omit<NewSession, "projectId"> =>
  session(id, { name: "stored", terminal: { id: "test/" }, status: "idle", startedAt: 1, ...patch })

const marker = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(dir, { recursive: true })
    yield* fs.writeFileString(path.join(dir, "keep"), "keep\n")
  })

const directoryOf = (id: string) =>
  Effect.flatMap(SessionStore.Service, (sessionStore) => sessionStore.sessionDirectory(id)).pipe(
    Effect.map((d) => d ?? ""),
  )

describe("repository-grouped worktrees at worktrees/<repository name>/<4 hex>: a name is reserved by creating its directory, so whatever already sits at a path takes that name", () => {
  test(
    "a name whose directory or dangling symlink already exists is skipped and left untouched",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const repository = yield* repositoryDirectoryName(repo)
      const taken = layout.allocationWorktree(repository, "ab01")
      yield* marker(taken)
      const link = layout.allocationWorktree(repository, "ab02")
      yield* fs.symlink("nowhere", link)
      const { sessionId: id } = yield* sessions.run(yield* runInput(repo))
      assert.strictEqual(yield* directoryOf(id), layout.allocationWorktree(repository, "ab03"))
      yield* until(sessionStore.getSession(id), (w) => (w ? (w.process?.placedAt ?? null) : undefined) !== null)
      assert.strictEqual(yield* fs.readFileString(path.join(taken, "keep")), "keep\n")
      assert.strictEqual(yield* fs.readLink(link), "nowhere")
    }),
    () => ({ crypto: scriptedLeaves(["ab01", "ab02", "ab03"]) }),
  )

  test(
    "a name an earlier session still records as its directory is skipped after that worktree was removed",
    Effect.gen(function* () {
      const layout = yield* Layout
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const repository = yield* repositoryDirectoryName(repo)
      yield* sessionStore.insertSession(storedRow("ses_aaaaaaaaaaaa0000000000000A"), yield* projectOf(repo), {
        cwd: layout.allocationWorktree(repository, "ab01"),
      })
      const { sessionId: id } = yield* sessions.run(yield* runInput(repo))
      assert.strictEqual(yield* directoryOf(id), layout.allocationWorktree(repository, "ab02"))
      assert.isUndefined(yield* sessionStore.earlierInDirectory(id))
    }),
    () => ({ crypto: scriptedLeaves(["ab01", "ab02"]) }),
  )

  test(
    "creation does not allocate inside an existing checkout at the repository name",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const herdr = yield* FakeRuntime
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const name = path.basename(repo)
      const parent = path.join(layout.worktrees, name)
      yield* fs.makeDirectory(layout.worktrees, { recursive: true })
      yield* (yield* FakeGit).git.addWorktree(repo, parent)
      yield* fs.writeFileString(path.join(parent, ".git"), "gitdir: elsewhere\n")
      const failed = yield* Effect.flip(sessions.run(yield* runInput(repo)))
      assert.strictEqual(failed._tag, "ExecutionAllocationFailed")
      assert.include(failed.message, parent)
      assert.lengthOf(yield* herdr.callsTo("open"), 0)
      assert.isTrue(yield* fs.exists(path.join(parent, ".git")))
      assert.isTrue(yield* fs.exists(path.join(parent, "README.md")))
    }),
  )

  test(
    "a failed launch keeps the worktree its session was accepted with",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const held = yield* herdr.hold("open")
      const { sessionId: id } = yield* (yield* CoreSession.Service).run(yield* runInput(repo))
      yield* held.reached
      const wt = yield* directoryOf(id)
      assert.isTrue(yield* fs.exists(wt))
      yield* fs.writeFileString(path.join(path.dirname(wt), "sibling"), "group\n")
      yield* held.release("failed")
      yield* until(sessionStore.getSession(id), (w) => !!w && exitedAt(w) !== null)
      assert.isTrue(yield* fs.exists(wt))
      assert.strictEqual(yield* fs.readFileString(path.join(path.dirname(wt), "sibling")), "group\n")
    }),
  )

  test(
    "a directory outside worktrees, or none recorded, deletes nothing",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const key = yield* projectOf(repo)
      const outside = Session.Id.make("ses_e5f6a7b8e5f6OutsideWork001")
      const none = Session.Id.make("ses_a7b8c9d0a7b8NoneRecorded01")
      const elsewhere = path.join(layout.home, "x", outside)
      yield* marker(elsewhere)
      yield* sessionStore.insertSession(storedRow(outside), key, { cwd: elsewhere })
      yield* sessionStore.insertSession(storedRow(none), key)
      const left = (yield* sessions.archive(outside))!
      assert.strictEqual(left.worktree, "kept")
      assert.include(left.reasons.join("\n"), "left alone")
      const empty = (yield* sessions.archive(none))!
      assert.strictEqual(empty.worktree, "kept")
      assert.strictEqual(empty.path, "")
      assert.include(empty.reasons.join("\n"), "nothing was deleted")
      assert.strictEqual(yield* fs.readFileString(path.join(elsewhere, "keep")), "keep\n")
    }),
  )

  test(
    "a held creation reserves its leaf, so the next draw does not alias it, even under a name differing only in case on a case-folding file system",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const sessions = yield* CoreSession.Service
      const sessionStore = yield* SessionStore.Service
      const layout = yield* Layout
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const other = yield* makeRepository
      yield* (yield* FakeGit).update(repo, { origin: "git@github.com:Org/MyRepo.git" })
      yield* (yield* FakeGit).update(other, { origin: "git@github.com:Other/myrepo.git" })
      const held = yield* herdr.hold("open")
      const first = yield* sessions.run(yield* runInput(repo))
      yield* held.reached
      assert.strictEqual(yield* directoryOf(first.sessionId), layout.allocationWorktree("MyRepo", "abcd"))
      assert.isTrue(
        yield* fs.exists(layout.allocationWorktree("MyRepo", "abcd")),
        "the directory exists before the terminal opens",
      )
      const second = yield* sessions.run(yield* runInput(other))
      yield* until(
        sessionStore.getSession(second.sessionId),
        (w): w is NonNullable<typeof w> => (w ? executionStateOf(w) : undefined) === "open",
      )
      const expected = sameWorktreeBucket("MyRepo", "myrepo") ? "abce" : "abcd"
      assert.strictEqual(yield* directoryOf(second.sessionId), layout.allocationWorktree("myrepo", expected))
      yield* held.release()
      yield* until(
        sessionStore.getSession(first.sessionId),
        (w): w is NonNullable<typeof w> => (w ? executionStateOf(w) : undefined) === "open",
      )
      assert.strictEqual(yield* directoryOf(first.sessionId), layout.allocationWorktree("MyRepo", "abcd"))
      assert.isTrue(yield* fs.exists(layout.allocationWorktree("MyRepo", "abcd")))
    }),
    () => ({ crypto: scriptedLeaves(["abcd", "abcd", "abce"]) }),
  )

  test(
    "exhausting the bounded name list, a directory and a file taking the names, opens nothing and inserts no row",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* CoreSession.Service
      const layout = yield* Layout
      const repo = yield* makeRepository
      yield* (yield* FakeGit).update(repo, { origin: "git@github.com:Org/MyRepo.git" })
      yield* marker(layout.allocationWorktree("MyRepo", "abcd"))
      const file = layout.allocationWorktree("MyRepo", "abce")
      yield* fs.writeFileString(file, "keep\n")
      const before = (yield* sessionStore.listSessions({ stopped: true })).map((row) => row.id)
      const failed = yield* Effect.flip(sessions.run(yield* runInput(repo)))
      assert.strictEqual(failed._tag, "ExecutionAllocationFailed")
      assert.include(failed.message, "no unused 4-hex")
      assert.lengthOf(yield* herdr.callsTo("open"), 0)
      assert.strictEqual(yield* fs.readFileString(file), "keep\n")
      assert.deepStrictEqual(
        (yield* sessionStore.listSessions({ stopped: true })).map((row) => row.id),
        before,
      )
    }),
    () => ({ crypto: scriptedLeaves(["abcd", "abce"]) }),
  )
  test(
    "an admission that fails after the directory was reserved leaves no directory behind",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const exit = yield* Effect.exit(sessions.run(yield* runInput(repo)))
      assert.isTrue(Exit.isFailure(exit))
      const parent = path.join(layout.worktrees, yield* repositoryDirectoryName(repo))
      assert.deepStrictEqual(yield* fs.readDirectory(parent), [])
    }),
    () => ({ sessionStore: (sessionStore) => ({ ...sessionStore, insertSession: () => Effect.die("insert failed") }) }),
  )

  test(
    "a run interrupted after its directory was reserved and before its admission leaves no directory and no row",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const files = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const herdr = yield* FakeRuntime
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const parent = path.join(layout.worktrees, yield* repositoryDirectoryName(repo))
      const reserved = () => fs.existsSync(parent) && fs.readdirSync(parent).length > 0

      const starting = yield* Effect.forkChild(
        sessions
          .run(yield* runInput(repo))
          .pipe(Effect.provideService(Scheduler.Scheduler, interruptOnceReady(reserved))),
      )

      const exit = yield* Fiber.await(starting)
      assert.isTrue(Exit.hasInterrupts(exit))
      assert.deepStrictEqual(yield* files.readDirectory(parent), [])
      assert.lengthOf(yield* sessionStore.listSessions({ stopped: true }), 0)
      assert.lengthOf(yield* herdr.callsTo("open"), 0)
    }),
  )

  const heldAfterInsert = () => {
    const inserted = Deferred.makeUnsafe<void>()
    const go = Deferred.makeUnsafe<void>()

    return {
      options: (): TestOptions => ({
        sessionStore: (sessionStore) => ({
          ...sessionStore,
          insertSession: (...args) =>
            sessionStore
              .insertSession(...args)
              .pipe(Effect.tap(() => Deferred.succeed(inserted, undefined).pipe(Effect.andThen(Deferred.await(go))))),
        }),
      }),
      inserted: Deferred.await(inserted),
      go: Deferred.succeed(go, undefined),
    }
  }

  const held = heldAfterInsert()
  test(
    "a run interrupted right after its admission still has exactly one launch owner",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const starting = yield* Effect.forkChild(sessions.run(yield* runInput(repo)))
      yield* held.inserted
      const interrupting = yield* Effect.forkChild(Fiber.interrupt(starting))
      yield* Effect.yieldNow
      yield* held.go
      yield* Fiber.join(interrupting)
      const [row] = yield* until(sessionStore.listSessions({ stopped: true }), (rows) => rows.length === 1)
      yield* until(sessionStore.getSession(row!.id), (w) => (w ? (w.process?.placedAt ?? null) : undefined) !== null)
      assert.lengthOf(yield* herdr.callsTo("open"), 1)
    }),
    held.options,
  )
})

describe("worktree.directory in vibest.json", () => {
  test(
    "a new worktree lands under the configured parent, which is created when its own parent exists",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const parent = path.join(layout.home, "elsewhere")
      yield* (yield* WorktreeLocation.Service).configure({ directory: parent })
      const { sessionId: id } = yield* sessions.run(yield* runInput(repo))
      assert.strictEqual(yield* directoryOf(id), path.join(parent, yield* repositoryDirectoryName(repo), "ab01"))
      assert.isTrue(yield* fs.exists(path.join(parent, yield* repositoryDirectoryName(repo), "ab01")))
    }),
    () => ({ crypto: scriptedLeaves(["ab01"]) }),
  )

  test(
    "a configured parent whose own parent is missing refuses the run and creates nothing",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const sessions = yield* CoreSession.Service
      const repo = yield* makeRepository
      const parent = path.join(layout.home, "unmounted", "worktrees")
      yield* (yield* WorktreeLocation.Service).configure({ directory: parent })
      const failed = yield* Effect.flip(sessions.run(yield* runInput(repo)))
      assert.strictEqual(failed._tag, "ExecutionAllocationFailed")
      assert.strictEqual(
        failed.message,
        `worktree.directory in vibest.json resolves to ${parent}, which does not exist and cannot be created (is its volume mounted?)`,
      )
      assert.isFalse(yield* fs.exists(path.join(layout.home, "unmounted")))
    }),
  )
})

describe("the commit a new worktree starts at", () => {
  test(
    "the checkout's own commit, or the one --worktree-base names; an unknown one refuses the run",
    Effect.gen(function* () {
      const sessions = yield* CoreSession.Service
      const fake = yield* FakeGit
      const repo = yield* makeRepository
      yield* fake.update(repo, { head: "aaaaaaa", bases: { "origin/next": "bbbbbbb" } })
      const input = yield* runInput(repo)
      const own = yield* sessions.run(input)
      const named = yield* sessions.run({ ...input, worktreeBase: "origin/next" })
      assert.strictEqual(yield* fake.git.head(yield* directoryOf(own.sessionId)), "aaaaaaa")
      assert.strictEqual(yield* fake.git.head(yield* directoryOf(named.sessionId)), "bbbbbbb")
      const refused = yield* Effect.flip(sessions.run({ ...input, worktreeBase: "nope" }))
      assert.strictEqual(refused._tag, "ExecutionAllocationFailed")
      assert.include(refused.message, "--worktree-base nope: ")
    }),
  )
})
