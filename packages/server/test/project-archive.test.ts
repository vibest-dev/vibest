import { assert, describe } from "@effect/vitest"
import { AutomationService } from "@vibest/core/automation/service"
import { archived } from "@vibest/core/database/rows"
import { ProjectArchive } from "@vibest/core/project/archive"
import { SessionStore } from "@vibest/core/session/store"
import { Layout } from "@vibest/schema/layout"
import { FakeGit, makeRepository, until } from "@vibest/testkit/fakes"
import { asCli, asEntry, client, failureTag, test } from "@vibest/testkit/rpc-helpers"
import { Cause, Effect, Exit, FileSystem, Option } from "effect"

const openProject = (repo: string) =>
  Effect.gen(function* () {
    const cli = asCli(yield* client, repo)

    return { cli, ...(yield* cli["server.project"]["project.open"]({ payload: {} })) }
  })

const listed = (cli: Effect.Success<ReturnType<typeof openProject>>["cli"], archived: boolean) =>
  cli["server.project"]
    ["project.list"]({ query: { all: archived } })
    .pipe(Effect.map((rows) => rows.map((row) => [row.id, row.archivedAt === null])))

const failureMessage = <A, E extends { readonly message: string }>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? Option.map(Cause.findErrorOption(exit.cause), (e) => e.message) : Option.none()

describe("project archive", () => {
  test(
    "archiving hides the project but keeps its folder; opening it again brings it back",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* Layout
      const { cli, projectId, directory } = yield* openProject(yield* makeRepository)
      const folder = layout.project(projectId)
      yield* fs.makeDirectory(folder, { recursive: true })
      yield* fs.writeFileString(`${folder}/notes.md`, "kept\n")

      const archived = yield* cli["server.project"]["project.archive"]({ payload: { project: directory } })
      assert.deepStrictEqual(archived, {
        id: projectId,
        archivedSessions: [],
        keptWorktrees: [],
        pausedAutomations: [],
      })
      assert.deepStrictEqual(yield* listed(cli, false), [])
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])
      assert.strictEqual(yield* fs.readFileString(`${folder}/notes.md`), "kept\n")

      assert.strictEqual((yield* cli["server.project"]["project.open"]({ payload: {} })).projectId, projectId)
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      yield* cli["server.project"]["project.archive"]({ payload: { project: projectId.slice(0, 12) } })
      assert.deepStrictEqual(yield* listed(cli, false), [])
    }),
  )

  test(
    "a project with only exited unarchived sessions archives without force, pauses automations and keeps dirty worktrees",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const git = yield* FakeGit
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const { cli, projectId, directory } = yield* openProject(repo)
      const entry = yield* asEntry(yield* client, repo)
      const entryId = (yield* sessionStore.latestRoot(projectId))!.id

      const automation = yield* entry["server.automation"]["automation.create"]({
        payload: {
          name: "a",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", code: "return 1;" },
        },
      })

      const { id: childId } = yield* entry["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" },
      })

      yield* until(sessionStore.getSession(childId), (row) => (row?.process?.placedAt ?? null) !== null)
      const childWorktree = (yield* sessionStore.sessionDirectory(childId))!

      yield* git.checkout(childWorktree, {
        state: { branch: "feat/wip", pushed: false, saved: false, why: "1 uncommitted change" },
      })

      yield* sessionStore.endProcess(entryId, "exited")
      yield* sessionStore.endProcess(childId, "stopped")

      const result = yield* cli["server.project"]["project.archive"]({ payload: { project: directory } })
      assert.strictEqual(result.id, projectId)
      assert.deepStrictEqual([...result.archivedSessions].sort(), [entryId, childId].sort())
      assert.isTrue(result.keptWorktrees.includes(childWorktree))
      assert.isTrue(yield* fs.exists(childWorktree))
      assert.deepStrictEqual(result.pausedAutomations, [automation.id])
      assert.strictEqual((yield* (yield* AutomationService.Service).get(automation.id)).status, "paused")
      assert.deepStrictEqual(yield* listed(cli, false), [])
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])
      assert.isTrue(archived((yield* sessionStore.getSession(entryId))!))
      assert.isTrue(archived((yield* sessionStore.getSession(childId))!))
    }),
  )

  test(
    "a project with live sessions is refused without force (naming only live sessions); force archives all unarchived sessions and pauses automations",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const { cli, projectId, directory } = yield* openProject(repo)
      const entry = yield* asEntry(yield* client, repo)
      const entryId = (yield* sessionStore.latestRoot(projectId))!.id

      const automation = yield* entry["server.automation"]["automation.create"]({
        payload: {
          name: "a",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", code: "return 1;" },
        },
      })

      const { id: exitedChildId } = yield* entry["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "done" },
      })

      yield* until(sessionStore.getSession(exitedChildId), (row) => (row?.process?.placedAt ?? null) !== null)
      yield* sessionStore.endProcess(exitedChildId, "exited")

      const refused = yield* Effect.exit(cli["server.project"]["project.archive"]({ payload: { project: directory } }))
      assert.strictEqual(failureTag(refused), "ProjectArchiveRefused")
      const message = Option.getOrElse(failureMessage(refused), () => "")
      assert.isTrue(message.includes(entryId), message)
      assert.isFalse(message.includes(exitedChildId), message)
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])
      assert.isFalse(archived((yield* sessionStore.getSession(exitedChildId))!))

      const forced = yield* cli["server.project"]["project.archive"]({ payload: { project: directory, force: true } })
      assert.deepStrictEqual([...forced.archivedSessions].sort(), [entryId, exitedChildId].sort())
      assert.deepStrictEqual(forced.pausedAutomations, [automation.id])
      assert.strictEqual((yield* (yield* AutomationService.Service).get(automation.id)).status, "paused")
      assert.deepStrictEqual(yield* listed(cli, false), [])
    }),
  )

  test(
    "sweep archives a project whose directory is gone when it has no live sessions, including exited unarchived sessions",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const sessionStore = yield* SessionStore.Service
      const kept = yield* openProject(yield* makeRepository)
      const goneRepo = yield* makeRepository
      const gone = yield* openProject(goneRepo)
      const exitedRepo = yield* makeRepository
      const exited = yield* openProject(exitedRepo)
      yield* asEntry(yield* client, exitedRepo)
      const exitedEntryId = (yield* sessionStore.latestRoot(exited.projectId))!.id
      yield* sessionStore.endProcess(exitedEntryId, "exited")
      const busyRepo = yield* makeRepository
      const busy = yield* openProject(busyRepo)
      yield* asEntry(yield* client, busyRepo)
      yield* fs.remove(goneRepo, { recursive: true })
      yield* fs.remove(exitedRepo, { recursive: true })
      yield* fs.remove(busyRepo, { recursive: true })

      assert.deepStrictEqual(
        [...(yield* (yield* ProjectArchive.Service).sweep())].sort(),
        [gone.projectId, exited.projectId].sort(),
      )
      assert.isTrue(archived((yield* sessionStore.getSession(exitedEntryId))!))
      assert.deepStrictEqual(yield* listed(kept.cli, false), [
        [kept.projectId, true],
        [busy.projectId, true],
      ])
    }),
  )

  test(
    "a read in an archived project returns its data and leaves it archived; starting a session there brings it back",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { cli, projectId } = yield* openProject(repo)
      yield* cli["server.issue"]["issue.create"]({ payload: { title: "kept" } })
      yield* cli["server.project"]["project.archive"]({ payload: { project: projectId } })

      assert.deepStrictEqual(
        (yield* cli["server.issue"]["issue.list"]({ query: {} })).map((issue) => issue.title),
        ["kept"],
      )
      assert.isTrue((yield* cli["server.project"]["project.info"]({ query: {} })).directory.endsWith(projectId))
      assert.deepStrictEqual(yield* cli["server.attention"]["attention.list"]({ query: {} }), [])
      assert.deepStrictEqual(yield* cli["server.project"]["project.search"]({ query: { query: "kept" } }), [])
      assert.deepStrictEqual(yield* cli["server.attention"]["attention.resolve"]({ payload: { all: true } }), [])
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])

      yield* cli["server.session"]["session.claim"]({
        payload: {
          agent: "coordinator",
          harness: "pi",
          fresh: false,
          terminal: { id: "test/archive-read" },
        },
      })
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      yield* cli["server.project"]["project.archive"]({ payload: { project: projectId, force: true } })
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])
      yield* cli["server.issue"]["issue.create"]({ payload: { title: "again" } })
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      yield* cli["server.project"]["project.archive"]({ payload: { project: projectId } })
      yield* cli["server.attention"]["attention.open"]({ payload: { summary: "need a decision" } })
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])
    }),
  )

  test(
    "a read where no project is recorded fails and records none; creating an issue or opening an item records it",
    Effect.gen(function* () {
      const read = asCli(yield* client, yield* makeRepository)

      const refused = <A, E extends { readonly _tag: string }>(call: Effect.Effect<A, E>) =>
        Effect.map(Effect.exit(call), failureTag)

      assert.deepStrictEqual(
        [
          yield* refused(read["server.issue"]["issue.list"]({ query: {} })),
          yield* refused(read["server.issue"]["issue.get"]({ params: { ref: "1" }, query: {} })),
          yield* refused(read["server.attention"]["attention.list"]({ query: {} })),
          yield* refused(read["server.attention"]["attention.resolve"]({ payload: { all: true } })),
          yield* refused(read["server.project"]["project.info"]({ query: {} })),
          yield* refused(read["server.project"]["project.search"]({ query: { query: "x" } })),
        ],
        Array.from({ length: 6 }, () => "NoSuchProject"),
      )
      assert.deepStrictEqual(yield* listed(read, true), [])

      yield* read["server.issue"]["issue.create"]({ payload: { title: "first" } })
      assert.lengthOf(yield* listed(read, false), 1)
      assert.lengthOf(yield* read["server.issue"]["issue.list"]({ query: {} }), 1)

      const asked = asCli(yield* client, yield* makeRepository)
      yield* asked["server.attention"]["attention.open"]({ payload: { summary: "pick one" } })
      assert.lengthOf(yield* listed(asked, false), 2)
    }),
  )
})
