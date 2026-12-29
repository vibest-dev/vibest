import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { assert, it, layer } from "@effect/vitest"
import { Config } from "@vibest/core/config"
import { database, session } from "@vibest/core/fakes/db"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { makeRepository } from "@vibest/core/fakes/repository"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import {
  createIsolatedWorktrees,
  createProject,
  projectRepositories,
  projectRoot,
  workspaceGit,
} from "@vibest/core/project/create"
import {
  locateKnownOrFolder,
  locateOrFolder,
  locateProject,
  moveProjectHere,
  resolveProject,
} from "@vibest/core/project/identity"
import { projectRemotes, rankedRemotes } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { copyIncluded } from "@vibest/core/worktree"
import { Git } from "@vibest/core/worktree/git"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import { renderError } from "@vibest/schema/guided-error"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, Deferred, Effect, Exit, Fiber, FileSystem, Layer, Path, PlatformError } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { TestClock } from "effect/testing"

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
      const first = yield* resolveProject(projects, yield* locateOrFolder(projects, repo))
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
      const located = yield* locateOrFolder(projects, moved)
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
      Effect.provide(WorktreeLocation.layer.pipe(Layer.provide(Config.testLayer()))),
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

    const { spawner, calls } = FakeSpawner.make((call) => {
      assert.strictEqual(call.command, "git")
      assert.strictEqual(call.args[0], "--no-optional-locks")

      if (call.args[1] === "for-each-ref") return {}
      assert.strictEqual(call.args[1], "status")

      return { stdout: status }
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
    const before = calls.length
    assert.strictEqual((yield* git.state(dir))!.why, "uncommitted changes")
    assert.lengthOf(calls.slice(before), 1)
    status = "# branch.head main\n# branch.ab +0 -2\n"
    assert.deepStrictEqual(yield* git.state(dir), { branch: "main", pushed: true, saved: true, why: "" })
  }).pipe(Effect.provide(files)),
)

it.effect(
  "git asked behind a change runs two commands at once over all repositories, and nobody else waits for it",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* fs.realPath(yield* tempDirectory("vibest-behind-"))
      const workspaces = [`${root}/one`, `${root}/two`]

      for (const workspace of workspaces)
        for (const name of ["a", "b", "c", "d"]) yield* fs.makeDirectory(`${workspace}/${name}`, { recursive: true })

      const started: string[] = []
      const two = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()

      const { spawner } = FakeSpawner.make((call) => {
        if (call.args.includes("--is-inside-work-tree")) return { exitCode: 128 }

        if (call.args.includes("--show-toplevel")) return { stdout: call.cwd }

        if (!call.args.includes("status")) return {}
        started.push(call.cwd!)

        return Effect.when(
          Deferred.succeed(two, undefined),
          Effect.sync(() => started.length === 2),
        ).pipe(Effect.as({ stdout: "# branch.head main\n", exitCode: Deferred.await(release).pipe(Effect.as(0)) }))
      })

      const git = yield* Git.Service.pipe(
        Effect.provide(Git.layer),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      )

      const reading = yield* Effect.forEach(workspaces, (workspace) => workspaceGit(workspace), {
        concurrency: "unbounded",
      }).pipe(Effect.provideService(Git.Service, git), Effect.provideService(Git.InBackground, true), Effect.forkChild)

      yield* Deferred.await(two)
      yield* git.head(root)
      assert.lengthOf(started, 2)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(reading)
      assert.lengthOf(started, 8)
    }).pipe(Effect.provide(files)),
)

it.effect("archive protects a nested repository and removes only refs older than 90 days after saving", () =>
  Effect.gen(function* () {
    const root = yield* tempDirectory("vibest-archive-")
    const day = 86400
    yield* TestClock.setTime(100 * day * 1000)
    let nested = true
    let dirty = true

    const { spawner, calls } = FakeSpawner.make(({ args, env }) => {
      if (args.includes("--git-common-dir")) return { stdout: root }

      if (args.includes("status")) return { stdout: dirty ? "?? new\n" : "" }

      if (args.includes("--contains")) return {}

      if (args.includes("for-each-ref"))
        return { stdout: `${9 * day} refs/vibest/old\n${11 * day} refs/vibest/recent\n` }

      if (args.includes("var")) return { exitCode: 1 }
      assert.isTrue(args.includes("core.hooksPath=/dev/null"))

      if (args.includes("diff-index")) return { stdout: nested ? ":000000 160000 0000000 1234567 A\tnew\n" : "" }

      if (args.includes("write-tree")) return { stdout: "tree" }

      if (args.includes("commit-tree")) {
        assert.includeMembers([...args], ["--no-gpg-sign", "user.name=Vibest", "tree", "-p", "HEAD"])

        return { stdout: "commit" }
      }

      if (args.includes("add")) assert.isString(env?.GIT_INDEX_FILE)

      return {}
    })

    const git = yield* Git.Service.pipe(
      Effect.provide(Git.layer),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    )

    const archive = git.archiveWorktree(root, `${root}/worktree`, "ses_test")
    assert.include((yield* Effect.flip(archive)).message, "nested Git repository")
    assert.isFalse(calls.some(({ args }) => args.includes("remove") || args.includes("update-ref")))
    nested = false
    assert.strictEqual(yield* archive, "refs/vibest/ses_test")
    assert.deepStrictEqual(
      calls.filter(({ args }) => args.includes("update-ref")).map(({ args }) => args.slice(-2)),
      [
        ["refs/vibest/ses_test", "commit"],
        ["-d", "refs/vibest/old"],
      ],
    )
    assert.includeMembers([...calls.at(-1)!.args], ["worktree", "remove", "--force"])

    dirty = false
    assert.strictEqual(yield* git.archiveWorktree(root, `${root}/loose`, "ses_loose"), "refs/vibest/ses_loose")
    assert.lengthOf(
      calls.filter(({ args }) => args.includes("commit-tree")),
      2,
    )
    assert.strictEqual(calls.find(({ args }) => args.includes("refs/vibest/ses_loose"))?.args.at(-1), "commit")
    assert.isFalse(calls.at(-1)!.args.includes("--force"))
  }).pipe(Effect.provide(files)),
)

it.effect("a repository's root and its place are each one git call, without asking first whether it is one", () =>
  Effect.gen(function* () {
    const repo = yield* tempDirectory("vibest-root-")

    const fake = FakeSpawner.make((call) =>
      call.args[1] === "rev-parse" ? { stdout: `${repo}\n${repo}/.git\n${repo}/.git\n` } : { exitCode: 1 },
    )

    yield* Effect.gen(function* () {
      assert.deepStrictEqual(yield* projectRoot(repo), { root: repo })
      assert.lengthOf(fake.calls, 1)
      yield* projectRepositories(repo)
    }).pipe(Effect.provide(Git.layer), Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fake.spawner))
    assert.deepStrictEqual(
      fake.calls.map((call) => call.args[1]),
      ["rev-parse", "rev-parse", "config"],
    )
  }).pipe(Effect.provide(files), Effect.scoped),
)

it.effect(
  "Git.inspect uses rev-parse for main and linked checkouts and reads remotes at the main root once per name",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const base = yield* fs.realPath(yield* tempDirectory("vibest-inspect-"))
      const repo = path.join(base, "repo")
      const wt = path.join(base, "wt")
      const sepWork = path.join(base, "sep-work")
      const sepGit = path.join(base, "sep", ".git")

      yield* fs.makeDirectory(repo, { recursive: true })
      yield* fs.makeDirectory(wt, { recursive: true })
      yield* fs.makeDirectory(sepWork, { recursive: true })

      let remoteConfig = [
        "remote.origin.url https://github.com/fork/repo.git",
        "remote.upstream.url git@github.com:org/repo.git",
      ].join("\n")

      const remoteUrls = new Map([
        ["origin", "https://github.com/fork/repo.git"],
        ["upstream", "git@github.com:org/repo.git"],
      ])

      const fake = FakeSpawner.make((call) => {
        const verb = call.args[1]

        if (verb === "rev-parse") {
          if (call.cwd === wt) return { stdout: `${wt}\n${repo}/.git/worktrees/wt\n${repo}/.git\n` }

          if (call.cwd === sepWork) return { stdout: `${sepWork}\n${sepGit}\n${sepGit}\n` }

          return { stdout: `${repo}\n${repo}/.git\n${repo}/.git\n` }
        }

        if (verb === "config") {
          assert.strictEqual(call.cwd, repo)

          return { stdout: `${remoteConfig}\n` }
        }

        if (verb === "remote" && call.args[2] === "get-url") {
          assert.strictEqual(call.cwd, repo)
          const url = remoteUrls.get(call.args[3]!)

          return url === undefined ? { exitCode: 1 } : { stdout: `${url}\n` }
        }

        return { exitCode: 1 }
      })

      const git = yield* Git.Service.pipe(
        Effect.provide(Git.layer),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fake.spawner),
      )

      let mark = 0
      const recent = () => fake.calls.slice(mark)

      mark = fake.calls.length
      const mainInfo = yield* git.inspect(repo)
      assert.strictEqual(mainInfo.mainCheckout, repo)
      assert.isTrue(mainInfo.isMainCheckout)
      assert.strictEqual(yield* mainInfo.remoteUrl("ranked"), "git@github.com:org/repo.git")
      assert.strictEqual(yield* mainInfo.remoteUrl("project"), "https://github.com/fork/repo.git")
      assert.strictEqual(yield* mainInfo.remoteUrl("ranked"), "git@github.com:org/repo.git")
      assert.deepStrictEqual(
        recent().map((call) => [call.cwd, call.args.slice(1, 4)]),
        [
          [repo, ["rev-parse", "--path-format=absolute", "--show-toplevel"]],
          [repo, ["config", "--get-regexp", "^remote\\..*\\.(url|gh-resolved)$"]],
          [repo, ["remote", "get-url", "upstream"]],
          [repo, ["remote", "get-url", "origin"]],
        ],
      )

      mark = fake.calls.length
      const wtInfo = yield* git.inspect(wt)
      assert.strictEqual(wtInfo.mainCheckout, repo)
      assert.isFalse(wtInfo.isMainCheckout)
      assert.strictEqual(yield* wtInfo.remoteUrl("ranked"), "git@github.com:org/repo.git")
      assert.strictEqual(yield* wtInfo.remoteUrl("project"), "https://github.com/fork/repo.git")
      assert.deepStrictEqual(
        recent().map((call) => [call.cwd, call.args[1]]),
        [
          [wt, "rev-parse"],
          [repo, "config"],
          [repo, "remote"],
          [repo, "remote"],
        ],
      )

      remoteConfig = ["remote.origin.url file:///local/repo", "remote.upstream.url git@github.com:org/repo.git"].join(
        "\n",
      )
      remoteUrls.set("origin", "file:///local/repo")

      mark = fake.calls.length
      const fallbackInfo = yield* git.inspect(wt)
      assert.strictEqual(yield* fallbackInfo.remoteUrl("ranked"), "git@github.com:org/repo.git")
      assert.strictEqual(yield* fallbackInfo.remoteUrl("project"), "git@github.com:org/repo.git")
      assert.deepStrictEqual(
        recent().map((call) => call.args.slice(1, 4)),
        [
          ["rev-parse", "--path-format=absolute", "--show-toplevel"],
          ["config", "--get-regexp", "^remote\\..*\\.(url|gh-resolved)$"],
          ["remote", "get-url", "upstream"],
          ["remote", "get-url", "origin"],
        ],
      )

      mark = fake.calls.length
      const sepInfo = yield* git.inspect(sepWork)
      assert.strictEqual(sepInfo.mainCheckout, sepWork)
      assert.isTrue(sepInfo.isMainCheckout)
      assert.deepStrictEqual(
        recent().map((call) => call.args[1]),
        ["rev-parse"],
      )
    }).pipe(Effect.provide(files), Effect.scoped),
)

const gitSays = (stderrAt: (cwd: string) => string) =>
  FakeSpawner.make((call) => ({ exitCode: 128, stderr: stderrAt(call.cwd ?? "") })).spawner

const noRepository = gitSays(() => "fatal: not a git repository (or any of the parent directories): .git")

const platformError = (_tag: "NotFound" | "PermissionDenied") =>
  PlatformError.systemError({ _tag, module: "test", method: "refused" })

const noGit = ChildProcessSpawner.make(() => Effect.fail(platformError("NotFound")))

const opened = (directory: string, spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]) =>
  Effect.flatMap(ProjectStore.Service, (projects) => locateOrFolder(projects, directory)).pipe(
    Effect.provide(Git.layer),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
  )

const refusal = (...given: Parameters<typeof opened>) => Effect.map(Effect.flip(opened(...given)), renderError)

layer(database(memorySqlOnly).pipe(Layer.provideMerge(files)))("a refused folder", (it) => {
  it.effect("names the .git that is no repository, in the folder, above it or directly below it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* tempDirectory("vibest-leftover-")

      for (const folder of ["empty/.git", "file", "above/.git", "above/2026", "below/attic/.git"])
        yield* fs.makeDirectory(`${root}/${folder}`, { recursive: true })
      yield* fs.writeFileString(`${root}/file/.git`, "gitdir: /gone/worktrees/notes\n")

      for (const [folder, leftover] of [
        ["empty", "empty/.git"],
        ["file", "file/.git"],
        ["above/2026", "above/.git"],
        ["below", "below/attic/.git"],
      ])
        assert.strictEqual(
          yield* refusal(`${root}/${folder}`, noRepository),
          `NotInRepository: Git says ${root}/${leftover} is not a repository\nNext: Repair it, or move it away to use the folder without Git.`,
        )
    }),
  )

  it.effect("says that Git is not installed only where there is a repository", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* tempDirectory("vibest-no-git-")
      yield* fs.makeDirectory(`${root}/shop/.git`, { recursive: true })
      yield* fs.makeDirectory(`${root}/notes`)
      assert.strictEqual(
        yield* refusal(`${root}/shop`, noGit),
        "NotInRepository: Git is not installed\nNext: Install Git, then run it again.",
      )
      assert.strictEqual((yield* opened(`${root}/notes`, noGit)).root, `${root}/notes`)
    }),
  )

  it.effect("repeats what git said when git itself fails, there or directly below", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* tempDirectory("vibest-broken-git-")
      const shop = `${root}/shop`
      yield* fs.makeDirectory(`${shop}/.git`, { recursive: true })

      const broken = gitSays((cwd) =>
        cwd === shop ? "fatal: bad config line 6 in file .git/config" : "fatal: not a git repository",
      )

      for (const folder of [shop, root])
        assert.strictEqual(
          yield* refusal(folder, broken),
          `NotInRepository: Git failed in ${shop}: bad config line 6 in file .git/config`,
        )
    }),
  )

  it.effect("says that Vibest may not read it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const closed = yield* tempDirectory("vibest-closed-")

      assert.strictEqual(
        yield* refusal(closed, noRepository).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            readDirectory: (path, options) =>
              path === closed ? Effect.fail(platformError("PermissionDenied")) : fs.readDirectory(path, options),
          }),
        ),
        `NotInRepository: Vibest may not read ${closed}`,
      )
    }),
  )

  it.effect("says that there is no such folder, a file included", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* tempDirectory("vibest-nowhere-")
      yield* fs.writeFileString(`${root}/README.md`, "")

      for (const path of [`${root}/nowhere`, `${root}/README.md`])
        assert.strictEqual(yield* refusal(path, noRepository), `NotInRepository: There is no folder ${path}`)
    }),
  )

  it.effect("does not read or run git in subfolders of a folder that is no project", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const projects = yield* ProjectStore.Service
      const root = yield* fs.realPath(yield* tempDirectory("vibest-no-scan-"))
      const combo = `${root}/combo`
      const home = `${root}/home`
      const foreign = `${root}/foreign`

      yield* projects.createProject(combo, [
        { path: `${combo}/app`, url: undefined },
        { path: `${combo}/sdk`, url: undefined },
      ])

      for (const folder of [
        `${home}/Desktop`,
        `${home}/Documents`,
        `${home}/Downloads`,
        `${home}/app/.git`,
        `${home}/sdk/.git`,
        `${foreign}/Documents`,
        `${foreign}/app/.git`,
        `${foreign}/sdk/.git`,
      ])
        yield* fs.makeDirectory(folder, { recursive: true })

      const forbidden = [
        `${home}/Desktop`,
        `${home}/Documents`,
        `${home}/Downloads`,
        `${home}/app`,
        `${home}/sdk`,
        `${foreign}/Documents`,
        `${foreign}/app`,
        `${foreign}/sdk`,
      ]

      const touched: Array<string> = []

      const record = (p: string) => {
        if (forbidden.some((prefix) => p === prefix || p.startsWith(`${prefix}/`))) touched.push(p)
      }

      const guardedFs: FileSystem.FileSystem = {
        ...fs,
        readDirectory: (p, options) => {
          record(p)

          return fs.readDirectory(p, options)
        },
        stat: (p) => {
          record(p)

          return fs.stat(p)
        },
        exists: (p) => {
          record(p)

          return fs.exists(p)
        },
      }

      const fake = FakeSpawner.make(() => ({
        exitCode: 128,
        stderr: "fatal: not a git repository (or any of the parent directories): .git",
      }))

      const run = <A, E>(effect: Effect.Effect<A, E, Git.Service | FileSystem.FileSystem | Path.Path>) =>
        effect.pipe(
          Effect.provide(Git.layer),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fake.spawner),
          Effect.provideService(FileSystem.FileSystem, guardedFs),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: home }))),
        )

      assert.isUndefined(yield* run(locateProject(projects, home)))
      assert.strictEqual((yield* Effect.flip(run(locateKnownOrFolder(projects, home))))._tag, "ProjectFolderRefused")
      assert.isUndefined(yield* run(locateProject(projects, foreign)))
      assert.strictEqual((yield* run(locateKnownOrFolder(projects, foreign))).root, foreign)
      assert.deepStrictEqual(touched, [])
      assert.deepStrictEqual(
        fake.calls.filter((call) =>
          forbidden.some((prefix) => call.cwd === prefix || call.cwd?.startsWith(`${prefix}/`)),
        ),
        [],
      )
    }),
  )
})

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

    const { spawner } = FakeSpawner.make((call) => {
      assert.strictEqual(call.command, "git")

      if (call.args.includes("rev-parse")) return { stdout: call.cwd === alias ? alias : repo }

      const op = call.args[call.args.indexOf("worktree") + 1]

      if (op === "add") {
        assert.include(call.args, "checkout.workers=0")
        calls.push("add")

        return Deferred.succeed(adding, undefined).pipe(
          Effect.as({ exitCode: Deferred.await(release).pipe(Effect.as(0)) }),
        )
      }

      assert.strictEqual(op, "list")
      calls.push("list")

      return {}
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

it.effect(
  "Git.addWorktree says that the repository has no commit yet, and keeps git's words for any other failure",
  () =>
    Effect.gen(function* () {
      const repo = yield* tempDirectory("vibest-unborn-")

      const refusalWith = (head: FakeSpawner.Process) => {
        const { spawner } = FakeSpawner.make((call) => {
          if (call.args.includes("worktree")) return { exitCode: 128, stderr: "fatal: invalid reference: HEAD" }

          return call.args.includes("--git-common-dir") ? { stdout: repo } : head
        })

        return Git.Service.use((git) => Effect.flip(git.addWorktree(repo, `${repo}/added`))).pipe(
          Effect.provide(Git.layer),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        )
      }

      const unborn = yield* refusalWith({ exitCode: 1 })
      assert.strictEqual(unborn.message, `${repo} has no commit yet`)
      assert.strictEqual(unborn.action, "Make one, then run vibest again.")
      assert.strictEqual((yield* refusalWith({ stdout: "aaaaaaa\n" })).message, "fatal: invalid reference: HEAD")
    }).pipe(Effect.provide(files), Effect.scoped),
)

it.effect("Git.startCommit fetches a branch of a remote first and reads a local branch as it is", () =>
  Effect.gen(function* () {
    const repo = yield* tempDirectory("vibest-base-")

    const { spawner, calls } = FakeSpawner.make((call) => {
      const line = call.args.slice(1).join(" ")

      if (line === "remote") return { stdout: "origin\n" }

      if (line === "rev-parse --path-format=absolute --git-common-dir") return { stdout: repo }

      if (line.startsWith("fetch ")) return {}

      if (line.endsWith(" refs/remotes/origin/feat/x^{commit}")) return { stdout: "aaaaaaa\n" }

      return line.endsWith(" main^{commit}") ? { stdout: "bbbbbbb\n" } : { exitCode: 1 }
    })

    const git = yield* Git.Service.pipe(
      Effect.provide(Git.layer),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    )

    const fetches = () => calls.filter((call) => call.args[1] === "fetch").map((call) => call.args.slice(2).join(" "))

    assert.strictEqual(yield* git.startCommit(repo, "main"), "bbbbbbb")
    assert.deepStrictEqual(fetches(), [])
    assert.strictEqual(yield* git.startCommit(repo, "origin/feat/x"), "aaaaaaa")
    assert.deepStrictEqual(fetches(), [
      "--quiet --no-tags --no-write-fetch-head -- origin +refs/heads/feat/x:refs/remotes/origin/feat/x",
    ])
    assert.include(
      (yield* Effect.flip(git.startCommit(repo, "feat/x"))).message,
      "has no branch or commit feat/x; name a branch of a remote with the remote, such as origin/feat/x",
    )
  }).pipe(Effect.provide(files), Effect.scoped),
)
