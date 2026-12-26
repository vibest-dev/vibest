import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asEntry, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders } from "@vibest/client/client"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { joinVirtual, until } from "@vibest/core/fakes/observe"
import { locateOrFolder, locateProject } from "@vibest/core/project/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { SessionId } from "@vibest/schema/id"
import { ConfigProvider, Effect, FileSystem } from "effect"

const projects = Effect.map(client, (raw) => authed(raw, cliHeaders())["server.project"])

const add = (directory: string) =>
  Effect.flatMap(projects, (project) => project["project.add"]({ payload: { directory } }))

const locate = (directory: string) =>
  Effect.flatMap(projects, (project) => project["project.locate"]({ query: { directory } }))

const folderWithNotes = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const folder = yield* tempDirectory("vibest-folder-")
  const notes = `${folder}/notes/2026`
  yield* fs.makeDirectory(notes, { recursive: true }).pipe(Effect.orDie)

  return { folder, notes }
})

describe("a project that is not a git repository", () => {
  test(
    "a folder is a project with no repositories, its subfolders belong to it, and it stays the same project after git init",
    Effect.gen(function* () {
      const { folder, notes } = yield* folderWithNotes
      assert.strictEqual(failureTag(yield* Effect.exit(locate(notes))), "NotInRepository")

      const added = yield* add(folder)
      assert.strictEqual(added.directory, folder)
      assert.deepStrictEqual(added.repositories, [])
      assert.strictEqual((yield* add(notes)).projectId, added.projectId)
      assert.strictEqual((yield* locate(notes)).projectId, added.projectId)

      yield* (yield* FakeGit).repository(folder)
      const repository = yield* add(folder)
      assert.strictEqual(repository.projectId, added.projectId)
      assert.deepStrictEqual(
        repository.repositories.map((entry) => entry.path),
        [folder],
      )
    }),
  )

  test(
    "after git init, the next session started there records the repository",
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.Service
      const { folder } = yield* folderWithNotes
      const { projectId } = yield* add(folder)
      yield* (yield* FakeGit).repository(folder)
      const entry = (yield* asEntry(yield* client, folder))["server.session"]
      yield* entry["session.run"]({ payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" } })
      const recorded = yield* until(projectStore.projectRemote(projectId), (repositories) => repositories.length > 0)
      assert.deepStrictEqual(
        recorded.map((repository) => repository.path),
        [folder],
      )
    }),
  )

  test(
    "where git answers nothing in a folder that has a .git, the folder is no project of its own and its agents do not share it",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { folder, notes } = yield* folderWithNotes
      yield* add(folder)
      const entry = (yield* asEntry(yield* client, folder))["server.session"]
      yield* fs.makeDirectory(`${folder}/.git`)

      for (const directory of [folder, notes])
        assert.strictEqual(failureTag(yield* Effect.exit(add(directory))), "NotInRepository")
      const input = { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" } as const
      const refused = yield* Effect.flip(entry["session.run"]({ payload: input }))
      assert.strictEqual(refused._tag, "ExecutionAllocationFailed")

      const { folder: parent } = yield* folderWithNotes
      yield* fs.makeDirectory(`${parent}/app/.git`, { recursive: true })
      assert.strictEqual(failureTag(yield* Effect.exit(add(parent))), "NotInRepository")
    }),
  )

  test(
    "an archived project counts only in its own folder",
    Effect.gen(function* () {
      const { folder, notes } = yield* folderWithNotes
      const { projectId } = yield* add(folder)
      yield* (yield* projects)["project.archive"]({ params: { projectId }, payload: {} })
      assert.strictEqual(failureTag(yield* Effect.exit(locate(notes))), "NotInRepository")
      assert.strictEqual((yield* add(notes)).directory, notes)
      assert.strictEqual((yield* add(folder)).projectId, projectId)
    }),
  )

  test(
    "the home folder and / cannot be opened, and a home folder recorded earlier takes in no folder below it",
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.Service
      const { folder: home, notes } = yield* folderWithNotes
      const atHome = Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: home })))
      assert.strictEqual(failureTag(yield* Effect.exit(add("/"))), "ProjectFolderRefused")
      assert.strictEqual(
        failureTag(yield* Effect.exit(locateOrFolder(projectStore, home).pipe(atHome))),
        "ProjectFolderRefused",
      )
      yield* projectStore.createProject(home, [])
      assert.strictEqual(
        failureTag(yield* Effect.exit(locateProject(projectStore, notes).pipe(atHome))),
        "NotInRepository",
      )
    }),
  )

  test(
    "project move continues a renamed folder",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { folder } = yield* folderWithNotes
      const { projectId } = yield* add(folder)
      const renamed = `${yield* tempDirectory("vibest-renamed-")}/kept`
      yield* fs.rename(folder, renamed)
      const moved = yield* (yield* projects)["project.move"]({ payload: { from: folder, to: renamed } })
      assert.strictEqual(moved.projectId, projectId)
      assert.strictEqual((yield* locate(renamed)).projectId, projectId)
    }),
  )

  test(
    "sessions share the folder without a worktree, a setup command or a git state, and archiving one leaves the folder",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const { folder } = yield* folderWithNotes
      yield* add(folder)
      const entry = (yield* asEntry(yield* client, folder))["server.session"]
      const input = { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" } as const

      const run = (options: { readonly worktreeSessionId?: string }) =>
        Effect.gen(function* () {
          const id = SessionId.make((yield* entry["session.run"]({ payload: { ...input, ...options } })).sessionId)
          yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
          assert.strictEqual(yield* sessionStore.sessionDirectory(id), folder)

          return id
        })

      const first = yield* run({})
      yield* run({ worktreeSessionId: first })
      assert.isNull((yield* sessions.status(first)).git)

      const based = yield* Effect.flip(entry["session.run"]({ payload: { ...input, worktreeBase: "main" } }))
      assert.strictEqual(based._tag, "ExecutionAllocationFailed")
      assert.include(based.message, "leave --worktree-base out")

      const archived = yield* joinVirtual(entry["session.archive"]({ params: { sessionId: first }, payload: {} }))

      assert.strictEqual(archived.worktree, "kept")
      assert.include(archived.reasons.join("\n"), `${folder} is the project's own directory`)
      assert.isTrue(yield* fs.exists(folder))
    }),
    { worktreeSetup: () => Effect.die("a plain folder has no worktree to set up") },
  )
})
