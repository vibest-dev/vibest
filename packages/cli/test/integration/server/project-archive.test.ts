import { assert, describe } from "@effect/vitest"
import { asCli, asEntry, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { AutomationService } from "@vibest/core/automation/service"
import { archived } from "@vibest/core/database/rows"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { ProjectArchive } from "@vibest/core/project/archive"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { Cause, Effect, Exit, FileSystem, Option } from "effect"

const openProject = (repo: string) =>
  Effect.gen(function* () {
    const cli = yield* asCli(yield* client, repo)

    return { cli, ...(yield* cli["server.project"]["project.add"]({ payload: { directory: repo } })) }
  })

const listed = (cli: Effect.Success<ReturnType<typeof openProject>>["cli"], archived: boolean) =>
  cli["server.project"]
    ["project.list"]({ query: { archived } })
    .pipe(Effect.map((rows) => rows.data.map((row) => [row.projectId, row.archivedAt === null])))

const failureMessage = <A, E extends { readonly message: string }>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? Option.map(Cause.findErrorOption(exit.cause), (e) => e.message) : Option.none()

const failure = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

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

      const archived = yield* cli["server.project"]["project.archive"]({
        params: { projectId: projectId },
        payload: {},
      })

      assert.deepStrictEqual(archived, {
        projectId,
        archivedSessionIds: [],
        keptWorktrees: [],
        pausedAutomationIds: [],
      })
      assert.deepStrictEqual(yield* listed(cli, false), [])
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])
      assert.strictEqual(yield* fs.readFileString(`${folder}/notes.md`), "kept\n")

      assert.strictEqual((yield* cli["server.project"]["project.add"]({ payload: { directory } })).projectId, projectId)
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      yield* cli["server.project"]["project.archive"]({ params: { projectId: projectId.slice(0, 12) }, payload: {} })
      assert.deepStrictEqual(yield* listed(cli, false), [])
    }),
  )

  test(
    "a project with only exited unarchived sessions archives without force, pauses automations and lists each worktree it cannot save once, never the repository",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const git = yield* FakeGit
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const { cli, projectId } = yield* openProject(repo)
      const entry = yield* asEntry(yield* client, repo)
      const entryId = (yield* sessionStore.lastOpenedRoot(projectId))!.id

      const automation = yield* entry["server.automation"]["automation.create"]({
        headers: {},
        payload: {
          name: "a",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "prompt", prompt: "check in" },
        },
      })

      const ran = yield* entry["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" },
      })

      const childId = SessionId.make(ran.sessionId)

      yield* until(sessionStore.getSession(childId), (row) => (row?.process?.placedAt ?? null) !== null)
      const childWorktree = (yield* sessionStore.sessionDirectory(childId))!

      yield* git.checkout(childWorktree, {
        state: { branch: "feat/wip", pushed: false, saved: false, why: "1 uncommitted change" },
        refuseSave: "cannot write ref",
      })

      const sharing = yield* entry["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "review", worktreeSessionId: childId },
      })

      const sharingId = SessionId.make(sharing.sessionId)
      yield* until(sessionStore.getSession(sharingId), (row) => (row?.process?.placedAt ?? null) !== null)

      yield* sessionStore.endProcess(entryId, "exited")
      yield* sessionStore.endProcess(childId, "stopped")
      yield* sessionStore.endProcess(sharingId, "stopped")

      const result = yield* cli["server.project"]["project.archive"]({ params: { projectId: projectId }, payload: {} })
      assert.strictEqual(result.projectId, projectId)
      assert.deepStrictEqual([...result.archivedSessionIds].sort(), [entryId, childId, sharingId].sort())
      assert.deepStrictEqual(result.keptWorktrees, [
        {
          sessionId: result.archivedSessionIds.findLast((id) => id !== entryId)!,
          path: childWorktree,
          reasons: ["worktree kept: git refused: cannot write ref"],
        },
      ])
      assert.isTrue(yield* fs.exists(childWorktree))
      assert.deepStrictEqual(result.pausedAutomationIds, [automation.automationId])
      assert.strictEqual((yield* (yield* AutomationService.Service).get(automation.automationId)).status, "paused")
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
      const { cli, projectId } = yield* openProject(repo)
      const entry = yield* asEntry(yield* client, repo)
      const entryId = (yield* sessionStore.lastOpenedRoot(projectId))!.id

      const automation = yield* entry["server.automation"]["automation.create"]({
        headers: {},
        payload: {
          name: "a",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "prompt", prompt: "check in" },
        },
      })

      const ran = yield* entry["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "done" },
      })

      const exitedChildId = SessionId.make(ran.sessionId)

      yield* until(sessionStore.getSession(exitedChildId), (row) => (row?.process?.placedAt ?? null) !== null)
      yield* sessionStore.endProcess(exitedChildId, "exited")

      const refused = yield* Effect.exit(
        cli["server.project"]["project.archive"]({ params: { projectId: projectId }, payload: {} }),
      )

      assert.strictEqual(failureTag(refused), "ProjectArchiveRefused")
      const message = Option.getOrElse(failureMessage(refused), () => "")
      assert.isTrue(message.includes(entryId), message)
      assert.isFalse(message.includes(exitedChildId), message)
      const error = failure(refused)
      assert.strictEqual(error?._tag, "ProjectArchiveRefused")

      if (error?._tag === "ProjectArchiveRefused")
        assert.deepStrictEqual(error.reason, { type: "live_sessions", sessionIds: [entryId] })
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])
      assert.isFalse(archived((yield* sessionStore.getSession(exitedChildId))!))

      const forced = yield* cli["server.project"]["project.archive"]({
        params: { projectId: projectId },
        payload: { force: true },
      })

      assert.deepStrictEqual([...forced.archivedSessionIds].sort(), [entryId, exitedChildId].sort())
      assert.deepStrictEqual(forced.pausedAutomationIds, [automation.automationId])
      assert.strictEqual((yield* (yield* AutomationService.Service).get(automation.automationId)).status, "paused")
      assert.deepStrictEqual(yield* listed(cli, false), [])
    }),
  )

  test(
    "an exited session already being archived refuses the unforced archive with that session, and archives nothing",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const { cli, projectId } = yield* openProject(repo)
      yield* asEntry(yield* client, repo)
      const entryId = (yield* sessionStore.lastOpenedRoot(projectId))!.id
      yield* sessionStore.endProcess(entryId, "exited")
      yield* (yield* SessionLive.Service).stop(entryId)

      const refused = yield* Effect.exit(
        cli["server.project"]["project.archive"]({ params: { projectId: projectId }, payload: {} }),
      )

      const error = failure(refused)
      assert.strictEqual(error?._tag, "ProjectArchiveRefused")

      if (error?._tag === "ProjectArchiveRefused") {
        assert.deepStrictEqual(error.reason, { type: "session_archive_failed", sessionId: entryId })
        assert.isTrue(error.message.includes(entryId), error.message)
      }

      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])
      assert.isFalse(archived((yield* sessionStore.getSession(entryId))!))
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
      const exitedEntryId = (yield* sessionStore.lastOpenedRoot(exited.projectId))!.id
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
      yield* cli["server.issue"]["issue.create"]({ headers: {}, payload: { title: "kept" } })
      yield* cli["server.project"]["project.archive"]({ params: { projectId: projectId }, payload: {} })

      assert.deepStrictEqual(
        (yield* cli["server.issue"]["issue.list"]({ headers: {}, query: {} })).data.map((issue) => issue.title),
        ["kept"],
      )
      assert.isTrue((yield* cli["server.project"]["project.current"]({ headers: {} })).directory.endsWith(projectId))
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])

      yield* cli["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "pi",
          terminal: { id: "test/archive-read" },
        },
      })
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      yield* cli["server.project"]["project.archive"]({ params: { projectId: projectId }, payload: { force: true } })
      assert.deepStrictEqual(yield* listed(cli, true), [[projectId, false]])
      yield* cli["server.issue"]["issue.create"]({ headers: {}, payload: { title: "again" } })
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])

      yield* cli["server.project"]["project.archive"]({ params: { projectId: projectId }, payload: {} })
      yield* cli["server.attention"]["attention.open"]({ headers: {}, payload: { summary: "need a decision" } })
      assert.deepStrictEqual(yield* listed(cli, false), [[projectId, true]])
    }),
  )
})
