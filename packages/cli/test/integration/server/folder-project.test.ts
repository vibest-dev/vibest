import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, asEntry, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { joinVirtual, until } from "@vibest/core/fakes/observe"
import { createIsolatedWorktrees } from "@vibest/core/project/create"
import { locateOrFolder, locateProject } from "@vibest/core/project/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { renderError } from "@vibest/schema/guided-error"
import { DIRECTORY_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, FileSystem, Path } from "effect"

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
    "a command that acts on a project says that its folder is in none, and names project add only where that makes it one",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const raw = yield* client
      const { folder } = yield* folderWithNotes

      const create = (directory: string) =>
        withHeaders(raw["server.issue"]["issue.create"]({ headers: {}, payload: { title: "Sort the notes" } }), {
          ...cliHeaders(),
          [DIRECTORY_HEADER]: directory,
        }).pipe(Effect.flip, Effect.map(renderError))

      const located = withHeaders(raw["server.project"]["project.locate"]({ query: { directory: folder } }), {
        ...cliHeaders(),
        [DIRECTORY_HEADER]: folder,
      }).pipe(Effect.flip, Effect.map(renderError))

      const inNone = `${folder} is in no project\nNext: Run vibest project add . to make it one.`
      assert.strictEqual(yield* create(folder), `Forbidden: ${inNone}`)
      assert.strictEqual(yield* located, `NotInRepository: ${inNone}`)
      assert.strictEqual(
        renderError(yield* Effect.flip(locate(folder))),
        `NotInRepository: ${folder} is in no project\nNext: Run vibest project add ${folder} to make it one.`,
      )
      const spaced = `${folder}/My Notes`
      yield* fs.makeDirectory(spaced)
      assert.strictEqual(
        renderError(yield* Effect.flip(locate(spaced))),
        `NotInRepository: ${spaced} is in no project\nNext: Run vibest project add '${spaced}' to make it one.`,
      )
      assert.include(yield* create("/"), "Forbidden: / cannot be a project")
      yield* fs.makeDirectory(`${folder}/.git`)
      assert.notInclude(yield* create(folder), "vibest project add")
    }),
  )

  test(
    "a project without a conversation has none to continue",
    Effect.gen(function* () {
      const { folder } = yield* folderWithNotes
      const { "server.session": session } = yield* asCli(yield* client, folder)

      const refused = yield* Effect.flip(
        session["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "claude",
            harnessSession: "continue",
            terminal: { id: "test/p1" },
          },
        }),
      )

      assert.strictEqual(
        renderError(refused),
        "SessionNotFound: No conversation to continue in this project\nNext: Run vibest to start one.",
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
      assert.isUndefined(yield* locateProject(projectStore, notes).pipe(atHome))
    }),
  )

  test(
    "a repository directly in the home folder does not make the home folder a project",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const projectStore = yield* ProjectStore.Service
      const { folder: home } = yield* folderWithNotes
      const atHome = Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: home })))
      const shop = `${home}/shop`
      yield* fs.makeDirectory(shop)
      yield* (yield* FakeGit).repository(shop)
      assert.strictEqual(
        renderError(yield* Effect.flip(locateOrFolder(projectStore, home).pipe(atHome))),
        `ProjectFolderRefused: ${home} cannot be a project: it holds all your other folders\nNext: Go to the folder you want to work in and open that one; nothing was recorded.`,
      )
      assert.isUndefined(yield* locateProject(projectStore, home).pipe(atHome))
      assert.strictEqual((yield* locateOrFolder(projectStore, shop).pipe(atHome)).root, shop)
    }),
  )

  test(
    "session.list in a folder that is no project does not treat its child repositories as a project even with an unrelated multi-repository project recorded",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const raw = yield* client
      const git = yield* FakeGit
      const combo = yield* fs.realPath(yield* tempDirectory("vibest-combo-"))
      yield* fs.makeDirectory(`${combo}/app`)
      yield* fs.makeDirectory(`${combo}/sdk`)
      yield* git.repository(`${combo}/app`)
      yield* git.repository(`${combo}/sdk`)
      yield* add(combo)

      const parent = yield* fs.realPath(yield* tempDirectory("vibest-non-project-"))
      const app = `${parent}/app`
      const sdk = `${parent}/sdk`
      yield* fs.makeDirectory(`${parent}/Desktop`)
      yield* fs.makeDirectory(app)
      yield* fs.makeDirectory(sdk)
      yield* git.repository(app)
      yield* git.repository(sdk)

      const listed = yield* withHeaders(raw["server.session"]["session.list"]({ headers: {}, query: {} }), {
        ...cliHeaders(),
        [DIRECTORY_HEADER]: parent,
      })

      assert.deepStrictEqual(listed.data, [])
      assert.strictEqual(
        renderError(yield* Effect.flip(locate(parent))),
        `NotInRepository: ${parent} is in no project\nNext: Run vibest project add ${parent} to make it one.`,
      )

      const added = yield* add(parent)
      assert.strictEqual(added.directory, parent)
      assert.deepStrictEqual(added.repositories.map((entry) => entry.path).sort(), [app, sdk])
      assert.strictEqual((yield* locate(parent)).projectId, added.projectId)
    }),
  )

  test(
    "opening a multi-repository subfolder inside an existing plain-folder project opens the subfolder",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const git = yield* FakeGit
      const work = yield* fs.realPath(yield* tempDirectory("vibest-work-"))
      const addedWork = yield* add(work)

      const stack = `${work}/stack`
      const app = `${stack}/app`
      const sdk = `${stack}/sdk`
      yield* fs.makeDirectory(app, { recursive: true })
      yield* fs.makeDirectory(sdk, { recursive: true })
      yield* git.repository(app)
      yield* git.repository(sdk)

      const addedStack = yield* add(stack)
      assert.notStrictEqual(addedStack.projectId, addedWork.projectId)
      assert.strictEqual(addedStack.directory, stack)
      assert.deepStrictEqual(addedStack.repositories.map((entry) => entry.path).sort(), [app, sdk])
    }),
  )

  test(
    "a managed worktree of a multi-repository project with different repository folder names is still located",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const git = yield* FakeGit
      const raw = yield* client
      const layout = yield* Layout
      const combo = yield* fs.realPath(yield* tempDirectory("vibest-renamed-wt-"))
      const one = `${combo}/one`
      const two = `${combo}/two`
      yield* fs.makeDirectory(one)
      yield* fs.makeDirectory(two)
      yield* git.repository(one)
      yield* git.repository(two)
      const added = yield* add(combo)

      const worktree = path.join(layout.worktrees, "combo", "a1b2")
      yield* createIsolatedWorktrees(
        [
          { name: "x", path: one },
          { name: "y", path: two },
        ],
        worktree,
      )

      assert.strictEqual((yield* locate(worktree)).projectId, added.projectId)

      const listed = yield* withHeaders(raw["server.session"]["session.list"]({ headers: {}, query: {} }), {
        ...cliHeaders(),
        [DIRECTORY_HEADER]: worktree,
      })

      assert.deepStrictEqual(listed.data, [])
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
