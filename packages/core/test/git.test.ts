import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { assert, it, layer } from "@effect/vitest"
import { database, session } from "@vibest/core/fakes/db"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { makeRepository } from "@vibest/core/fakes/repository"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { createIsolatedWorktrees, createProject } from "@vibest/core/project/create"
import { locateProject, moveProjectHere, resolveProject } from "@vibest/core/project/identity"
import { projectRemotes, rankedRemotes } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { copyIncluded } from "@vibest/core/worktree"
import { Git } from "@vibest/core/worktree/git"
import { Layout } from "@vibest/schema/layout"
import { fakeHandle } from "@vibest/util/fakes/fake-handle"
import { Deferred, Effect, Exit, Fiber, FileSystem, Layer, Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const files = Layer.merge(BunFileSystem.layer, BunPath.layer)

layer(FakeGit.layers.pipe(Layer.provideMerge(files)))("Git consumers", (it) => {
  it.effect("a failed or interrupted copy removes only the folders the project creation owned", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const fake = yield* FakeGit
      const app = yield* makeRepository
      const sdk = yield* makeRepository
      yield* fake.update(sdk, { copyFails: "cannot copy sdk" })

      const interrupted = {
        ...fake.git,
        copyRepository: (copy) => fake.git.copyRepository(copy).pipe(Effect.andThen(Effect.interrupt)),
      } satisfies Git.Interface

      for (const existing of [true, false]) {
        const dest = path.join(yield* tempDirectory("vibest-project-"), "combo")

        if (existing) yield* fs.makeDirectory(dest)
        const error = yield* Effect.flip(createProject(dest, [app, sdk]))
        assert.include(error.message, "cannot copy sdk")
        assert.strictEqual(yield* fs.exists(dest), existing)

        if (existing) assert.deepStrictEqual(yield* fs.readDirectory(dest), [])
        const copy = createProject(dest, [app]).pipe(Effect.provideService(Git.Service, interrupted))
        const exit = yield* Effect.exit(copy)
        assert.isTrue(Exit.hasInterrupts(exit))
        assert.strictEqual(yield* fs.exists(dest), existing)

        if (existing) assert.deepStrictEqual(yield* fs.readDirectory(dest), [])
      }
    }),
  )

  it.effect("a failed include rolls back both worktrees, not an earlier allocation", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const fake = yield* FakeGit
      const app = yield* makeRepository
      const sdk = yield* makeRepository
      const root = yield* tempDirectory("vibest-multi-")
      const kept = path.join(root, "kept")
      const workspace = path.join(root, "ws")
      yield* fake.git.addWorktree(app, kept)
      yield* fake.update(sdk, { includes: ["missing.env"] })

      const folders = [
        { name: "app", path: app },
        { name: "sdk", path: sdk },
      ]

      const error = yield* Effect.flip(createIsolatedWorktrees(folders, workspace))
      assert.strictEqual(error._tag, "CopyFailed")
      assert.isFalse(yield* fs.exists(workspace))
      assert.deepStrictEqual(yield* fake.git.linkedWorktrees(app), [kept])
      assert.deepStrictEqual(yield* fake.git.linkedWorktrees(sdk), [])
      assert.isTrue(yield* fs.exists(kept))
    }),
  )

  it.effect("only source candidates ignored by the destination are copied, once", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const fake = yield* FakeGit
      const repo = yield* makeRepository
      const wt = yield* tempDirectory("vibest-wt-")
      yield* fake.update(repo, { includes: ["shared.env", "local.env"] })
      yield* fs.writeFileString(`${repo}/shared.env`, "shared")
      yield* fs.writeFileString(`${repo}/local.env`, "private")

      const git = {
        ...fake.git,
        ignored: (dir, paths) => Effect.succeed(dir === wt ? paths.filter((p) => p === "shared.env") : []),
      } satisfies Git.Interface

      const copy = copyIncluded(repo, wt).pipe(Effect.provideService(Git.Service, git))
      assert.deepStrictEqual(yield* copy, ["shared.env"])
      assert.deepStrictEqual(yield* fs.readDirectory(wt), ["shared.env"])
      assert.deepStrictEqual(yield* copy, [])
    }),
  )

  it.effect("a move through a symlink repairs only owned worktrees and keeps the project id on retry", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const fake = yield* FakeGit
      const root = yield* tempDirectory("vibest-move-")
      const alias = path.join(root, "alias")
      const parent = path.join(root, "physical", "parent")
      const repo = path.join(parent, "repo")
      const moved = path.join(root, "moved")
      yield* fs.makeDirectory(repo, { recursive: true })
      yield* fs.symlink(path.dirname(parent), alias)
      yield* fake.repository(repo)
      const projects = yield* ProjectStore.Service
      const sessions = yield* SessionStore.Service
      const first = yield* resolveProject(projects, yield* locateProject(repo))
      const inside = "ses_aaaaaaaaaaaaGitMoveSessA01"
      const outside = "ses_bbbbbbbbbbbbGitMoveSessB01"
      yield* sessions.insertSession(session(inside), first.id, { cwd: `${repo}/sub` })
      yield* sessions.insertSession(session(outside), first.id, { cwd: `${repo}-other` })
      const layout = yield* Layout
      const ours = layout.allocationWorktree("repo", "ab12")
      const external = `${layout.worktrees}-other`

      for (const [name, dir] of Object.entries({ ours, external })) {
        const admin = path.join(repo, ".git", "worktrees", name)
        yield* fs.makeDirectory(admin, { recursive: true })
        yield* fs.makeDirectory(dir, { recursive: true })
        yield* fs.writeFileString(path.join(admin, "gitdir"), `${dir}/.git\n`)
        yield* fs.writeFileString(path.join(dir, ".git"), `gitdir: ${admin}\n`)
      }

      yield* fs.rename(repo, moved)
      yield* fs.rename(parent, path.join(root, "renamed"))
      yield* fake.repository(moved)
      const located = yield* locateProject(moved)
      const from = path.join(alias, "parent", "repo")
      const stopped = { ...projects, moveProject: () => Effect.die("vibestd stopped") }
      assert.isTrue(Exit.isFailure(yield* Effect.exit(moveProjectHere(stopped, located, from))))
      assert.strictEqual(yield* projects.projectDirectory(first.id), repo)
      const pointer = (dir: string) => fs.readFileString(path.join(dir, ".git"))
      assert.strictEqual(yield* pointer(ours), `gitdir: ${moved}/.git/worktrees/ours\n`)
      assert.strictEqual(yield* pointer(external), `gitdir: ${repo}/.git/worktrees/external\n`)
      const done = yield* moveProjectHere(projects, located, from)
      assert.deepStrictEqual(done.repaired, [])
      assert.deepStrictEqual(done.manual, [`git -C ${moved} worktree repair ${external}`])
      assert.strictEqual(yield* pointer(external), `gitdir: ${repo}/.git/worktrees/external\n`)
      assert.strictEqual(done.id, first.id)
      assert.strictEqual(done.from, repo)
      assert.strictEqual(yield* projects.projectDirectory(first.id), moved)
      assert.strictEqual(yield* sessions.sessionDirectory(inside), `${moved}/sub`)
      assert.strictEqual(yield* sessions.sessionDirectory(outside), `${repo}-other`)
    }).pipe(
      Effect.provide(database(memorySqlOnly)),
      Effect.provide(Layer.effect(Layout, tempDirectory("vibest-home-").pipe(Effect.flatMap(Layout.make)))),
    ),
  )
})

it("a project prefers the fork's origin even when repository links prefer upstream", () => {
  const config = "remote.origin.url git@example.com:fork/repo.git\nremote.upstream.url git@example.com:org/repo.git"
  assert.deepStrictEqual(projectRemotes(config), ["origin", "upstream"])
  assert.deepStrictEqual(rankedRemotes(config), ["upstream", "origin"])
})

it.effect("Git.layer reads status without optional locks and distinguishes loose commits from edits", () =>
  Effect.gen(function* () {
    const dir = yield* tempDirectory("vibest-status-")
    let status = "# branch.head (detached)\n"

    const spawner = ChildProcessSpawner.make((command) => {
      if (!ChildProcess.isStandardCommand(command)) return Effect.die("unexpected pipeline")
      assert.strictEqual(command.command, "git")
      assert.strictEqual(command.args[0], "--no-optional-locks")

      if (command.args[1] === "for-each-ref") return Effect.succeed(fakeHandle(Stream.empty))
      assert.strictEqual(command.args[1], "status")

      return Effect.succeed(fakeHandle(Stream.make(new TextEncoder().encode(status))))
    })

    const git = yield* Git.Service.pipe(
      Effect.provide(Git.layer),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    )

    assert.deepStrictEqual(yield* git.state(dir), {
      branch: "",
      pushed: false,
      saved: false,
      why: "commits not on any branch",
    })
    status += "? edits.txt\n"
    assert.strictEqual((yield* git.state(dir))!.why, "uncommitted changes")
    status = "# branch.head main\n# branch.ab +0 -2\n"
    assert.deepStrictEqual(yield* git.state(dir), { branch: "main", pushed: true, saved: true, why: "" })
  }).pipe(Effect.provide(files)),
)

it.effect("Git.layer makes a list through an alias wait for the same repository's worktree add", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* tempDirectory("vibest-lock-")
    const repo = `${root}/repo`
    const alias = `${root}/alias`
    yield* fs.makeDirectory(repo)
    yield* fs.symlink(repo, alias)
    const adding = yield* Deferred.make<void>()
    const resolved = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const calls: string[] = []

    const spawner = ChildProcessSpawner.make((command) => {
      if (!ChildProcess.isStandardCommand(command)) return Effect.die("unexpected pipeline")
      assert.strictEqual(command.command, "git")
      const [, verb, op] = command.args

      if (verb === "rev-parse") {
        const common = command.options.cwd === alias ? alias : repo

        return Effect.succeed(fakeHandle(Stream.make(new TextEncoder().encode(common))))
      }

      assert.strictEqual(verb, "worktree")

      if (op === "add") {
        calls.push("add")
        const exitCode = Deferred.await(release).pipe(Effect.as(0))

        return Deferred.succeed(adding, undefined).pipe(Effect.as(fakeHandle(Stream.empty, { exitCode })))
      }

      assert.strictEqual(op, "list")
      calls.push("list")

      return Effect.succeed(fakeHandle(Stream.empty))
    })

    const git = yield* Git.Service.pipe(
      Effect.provide(Git.layer),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        realPath: (p) =>
          p === alias ? fs.realPath(p).pipe(Effect.tap(() => Deferred.succeed(resolved, undefined))) : fs.realPath(p),
      }),
    )

    const add = yield* Effect.forkChild(git.addWorktree(repo, `${root}/added`))
    yield* Deferred.await(adding)
    const list = yield* Effect.forkChild(git.linkedWorktrees(alias))
    yield* Deferred.await(resolved)
    yield* Effect.yieldNow
    assert.deepStrictEqual(calls, ["add"])
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(add)
    yield* Fiber.join(list)
    assert.deepStrictEqual(calls, ["add", "list"])
  }).pipe(Effect.provide(files)),
)
