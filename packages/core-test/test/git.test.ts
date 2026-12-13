import { assert, describe, it, layer } from "@effect/vitest"
import {
  createIsolatedWorktrees,
  createProject,
  listProjectRepositories,
  projectRoot,
  workspaceGit,
} from "@vibest/core/project/create"
import { locateProject, moveProjectHere, resolveProject } from "@vibest/core/project/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { copyIncluded, gitState, mainCheckout } from "@vibest/core/worktree"
import { Git, GIT_CONCURRENCY } from "@vibest/core/worktree/git"
import { Layout } from "@vibest/schema/layout"
import { Project } from "@vibest/schema/project"
import { tempDirectory } from "@vibest/testkit/fakes"
import * as Platform from "@vibest/testkit/platform"
import { database, session } from "@vibest/testkit/unit-helpers"
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  type Scope,
  Stream,
} from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { TestClock } from "effect/testing"

const ownGitHome = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "vibest-git-home-" }))
    const env = { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: "1" }

    return ChildProcessSpawner.make((command) =>
      spawner.spawn(
        ChildProcess.isStandardCommand(command)
          ? ChildProcess.make(command.command, command.args, {
              ...command.options,
              env: { ...command.options.env, ...env, VIBEST_REAP_FILE: undefined },
              extendEnv: true,
            })
          : command,
      ),
    )
  }),
).pipe(Layer.orDie)

const live = Git.layer.pipe(Layer.provideMerge(ownGitHome), Layer.provideMerge(Platform.services))

const sh = (cwd: string, ...args: string[]) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    const handle = yield* spawner.spawn(
      ChildProcess.make("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd }),
    )

    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    )

    if (exitCode !== 0) return yield* Effect.die(new Error(`git ${args.join(" ")}: ${stderr.trim()}`))

    return stdout.trim()
  }).pipe(Effect.scoped, Effect.orDie)

const repositoryWithOneCommitOnMain = (parent: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = path.join(parent, name)
    yield* fs.makeDirectory(root, { recursive: true })
    yield* sh(root, "init", "-q", "-b", "main")
    yield* fs.writeFileString(path.join(root, "README.md"), `${name}\n`)
    yield* sh(root, "add", ".")
    yield* sh(root, "commit", "-q", "-m", "init")

    return root
  }).pipe(Effect.orDie)

const makeRepository = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* repositoryWithOneCommitOnMain(yield* tempDirectory("vibest-repo-"), "repo")
  yield* fs.writeFileString(path.join(root, "CLAUDE.md"), "local rules\n")

  return root
})

const scopedRealPathTempDirectory = tempDirectory

const test = <E>(
  name: string,
  program: Effect.Effect<void, E, Layer.Success<typeof live> | Scope.Scope>,
  timeout?: number,
) => {
  const run = () => program.pipe(Effect.provide(live))

  return timeout === undefined ? it.effect(name, run) : it.effect(name, run, timeout)
}

const failure = <A, E extends { message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(effect)

    if (Exit.isSuccess(exit)) return assert.fail("expected a failure")
    const error = Cause.findErrorOption(exit.cause)

    return Option.isSome(error) ? error.value.message : assert.fail(`not a failure: ${exit.cause}`)
  })

describe("git, the live layer: worktree add and remove", () => {
  test(
    "the main checkout from anywhere inside, a linked worktree included; add lists it, remove deletes it, git refuses a dirty one",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const git = yield* Git.Service
      const repo = yield* makeRepository
      assert.strictEqual(yield* mainCheckout(repo), repo)
      yield* fs.makeDirectory(path.join(repo, "sub"))
      assert.strictEqual(yield* mainCheckout(path.join(repo, "sub")), repo)
      assert.isTrue(yield* git.isMainCheckout(path.join(repo, "sub")))
      assert.strictEqual(
        (yield* Effect.flip(mainCheckout(yield* tempDirectory("vibest-none-"))))._tag,
        "NotInRepository",
      )
      const linked = path.join(yield* tempDirectory("vibest-linked-"), "wt")
      yield* git.addWorktree(repo, linked)
      assert.strictEqual(yield* mainCheckout(linked), repo)
      assert.isFalse(yield* git.isMainCheckout(linked))
      assert.strictEqual(yield* git.topLevel(path.join(linked)), linked)
      assert.strictEqual(yield* fs.readFileString(path.join(linked, "README.md")), "repo\n")
      assert.isFalse(yield* fs.exists(path.join(linked, "CLAUDE.md")))
      assert.deepStrictEqual(yield* git.linkedWorktrees(repo), [linked])
      assert.deepStrictEqual(yield* git.uncommitted(repo), ["?? CLAUDE.md"])
      assert.strictEqual(yield* git.currentBranch(repo), "main")
      assert.strictEqual(yield* git.currentBranch(linked), "")
      assert.isUndefined(yield* git.originUrl(repo))
      yield* sh(repo, "remote", "add", "origin", "git@github.com:Org/MyRepo.git")
      assert.strictEqual(yield* git.originUrl(linked), "git@github.com:Org/MyRepo.git")
      assert.strictEqual(yield* git.remoteUrl(linked), "git@github.com:Org/MyRepo.git")
      yield* sh(repo, "remote", "add", "upstream", "https://gitlab.com/group/sub/my-repo.git")
      assert.strictEqual(yield* git.remoteUrl(repo), "https://gitlab.com/group/sub/my-repo.git")
      yield* sh(repo, "config", "remote.origin.gh-resolved", "base")
      assert.strictEqual(yield* git.remoteUrl(repo), "git@github.com:Org/MyRepo.git")
      yield* sh(repo, "config", "remote.aaa.gh-resolved", "base")
      yield* sh(repo, "config", "remote.aaa.url", "/srv/git/r.git")
      assert.strictEqual(yield* git.remoteUrl(repo), "git@github.com:Org/MyRepo.git")
      yield* sh(repo, "config", "url.https://gitlab.example/group/.insteadOf", "corp/")
      yield* sh(repo, "remote", "set-url", "aaa", "corp/team/widget.git")
      assert.strictEqual(yield* git.remoteUrl(repo), "https://gitlab.example/group/team/widget.git")

      yield* fs.writeFileString(path.join(linked, "x.txt"), "x\n")
      assert.include((yield* Effect.flip(git.removeWorktree(repo, linked))).message, "untracked")
      yield* fs.remove(path.join(linked, "x.txt"))
      yield* git.removeWorktree(repo, linked)
      assert.isFalse(yield* fs.exists(linked))
      assert.deepStrictEqual(yield* git.linkedWorktrees(repo), [])
    }),
  )

  test(
    "remoteUrl with project order picks origin over gh-resolved upstream, then gh-resolved, then first configured remote, skipping local remotes and gh-resolved false",
    Effect.gen(function* () {
      const git = yield* Git.Service

      const fork = yield* makeRepository
      assert.isUndefined(yield* git.remoteUrl(fork, "project"))
      yield* sh(fork, "remote", "add", "origin", "git@github.com:forker/repo.git")
      yield* sh(fork, "remote", "add", "upstream", "https://github.com/org/repo.git")
      yield* sh(fork, "config", "remote.upstream.gh-resolved", "base")
      assert.strictEqual(yield* git.remoteUrl(fork, "project"), "git@github.com:forker/repo.git")
      assert.strictEqual(yield* git.remoteUrl(fork), "https://github.com/org/repo.git")

      const noOrigin = yield* makeRepository
      yield* sh(noOrigin, "remote", "add", "firstremote", "https://github.com/first/my.url")
      yield* sh(noOrigin, "remote", "add", "alpha", "https://github.com/alpha/repo.git")
      assert.strictEqual(yield* git.remoteUrl(noOrigin, "project"), "https://github.com/first/my.url")
      yield* sh(noOrigin, "remote", "add", "upstream", "https://github.com/org/repo.git")
      yield* sh(noOrigin, "config", "remote.upstream.gh-resolved", "false")
      assert.strictEqual(yield* git.remoteUrl(noOrigin, "project"), "https://github.com/first/my.url")
      yield* sh(noOrigin, "config", "remote.upstream.gh-resolved", "base")
      assert.strictEqual(yield* git.remoteUrl(noOrigin, "project"), "https://github.com/org/repo.git")

      const localOnly = yield* makeRepository
      yield* sh(localOnly, "remote", "add", "origin", "/tmp/bare.git")
      yield* sh(localOnly, "remote", "add", "backup", "file:///tmp/bare.git")
      assert.isUndefined(yield* git.remoteUrl(localOnly, "project"))
    }),
  )
})

describe("git, the live layer: reading a worktree's git state", () => {
  test(
    "takes no index lock, so a run's git worktree add at that moment does not fail on index.lock",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const repo = yield* makeRepository
      const index = path.join(repo, ".git", "index")
      const before = (yield* fs.stat(index)).ino
      yield* gitState(repo)
      assert.deepStrictEqual((yield* fs.stat(index)).ino, before)
    }),
  )
})

describe("git, the live layer: project copies", () => {
  test(
    "copies each repository as an independent clone on its branch, origin preserved, uncommitted changes reported",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const sources = yield* scopedRealPathTempDirectory("vibest-sources-")
      const app = yield* repositoryWithOneCommitOnMain(sources, "local-app")
      yield* sh(app, "remote", "add", "origin", "https://example.com/acme/app.git")
      yield* sh(app, "update-ref", "refs/remotes/origin/main", "HEAD")
      yield* sh(app, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
      yield* sh(app, "switch", "-q", "-c", "feature")
      yield* sh(app, "config", "branch.feature.remote", "origin")
      yield* sh(app, "config", "branch.feature.merge", "refs/heads/main")
      yield* fs.writeFileString(path.join(app, "README.md"), "edited\n")
      yield* fs.writeFileString(path.join(app, "new.txt"), "new\n")
      const sdk = yield* repositoryWithOneCommitOnMain(sources, "sdk")

      const directory = path.join(yield* scopedRealPathTempDirectory("vibest-project-"), "combo")
      const project = yield* createProject(directory, [app, path.join(sdk, ".")])
      assert.strictEqual(project.directory, directory)
      assert.deepStrictEqual(
        project.folders.map((f) => [f.name, f.source, f.path, f.branch, f.url]),
        [
          ["app", app, path.join(directory, "app"), "feature", "https://example.com/acme/app.git"],
          ["sdk", sdk, path.join(directory, "sdk"), "main", undefined],
        ],
      )
      assert.deepStrictEqual(project.folders[0]!.uncommitted, [" M README.md", "?? new.txt"])
      assert.deepStrictEqual(project.folders[1]!.uncommitted, [])

      const copy = path.join(directory, "app")
      assert.strictEqual((yield* fs.stat(copy)).type, "Directory")
      assert.strictEqual(yield* fs.readFileString(path.join(copy, "README.md")), "local-app\n")
      assert.isFalse(yield* fs.exists(path.join(copy, "new.txt")))
      assert.strictEqual(yield* sh(copy, "branch", "--show-current"), "feature")
      assert.strictEqual(yield* sh(copy, "remote"), "origin")
      assert.strictEqual(yield* sh(copy, "config", "--get", "remote.origin.url"), "https://example.com/acme/app.git")
      assert.strictEqual(yield* sh(copy, "rev-parse", "origin/main"), yield* sh(app, "rev-parse", "origin/main"))
      assert.strictEqual(yield* sh(copy, "symbolic-ref", "refs/remotes/origin/HEAD"), "refs/remotes/origin/main")
      assert.strictEqual(yield* sh(copy, "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/main")
      assert.isFalse(yield* fs.exists(path.join(copy, ".git/objects/info/alternates")))
      const head = yield* sh(copy, "rev-parse", "HEAD")
      const headObject = path.join(copy, ".git/objects", head.slice(0, 2), head.slice(2))
      assert.strictEqual(Option.getOrUndefined((yield* fs.stat(headObject)).nlink), 1n)

      const plain = path.join(directory, "sdk")
      assert.strictEqual(yield* sh(plain, "remote"), "")
      assert.strictEqual(yield* sh(plain, "branch", "--show-current"), "main")
      assert.strictEqual(yield* sh(app, "status", "--porcelain"), "M README.md\n?? new.txt")
    }),
  )

  test(
    "a failed copy (an unborn repository passes inspection, then fails the clone) removes only what the call created",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const sources = yield* scopedRealPathTempDirectory("vibest-sources-")
      const app = yield* repositoryWithOneCommitOnMain(sources, "app")
      const unbornRepository = path.join(sources, "unborn")
      yield* fs.makeDirectory(unbornRepository)
      yield* sh(unbornRepository, "init", "-q", "-b", "main")
      const base = yield* scopedRealPathTempDirectory("vibest-project-")

      const fresh = path.join(base, "fresh")
      assert.match(yield* failure(createProject(fresh, [app, unbornRepository])), /copy .*unborn/)
      assert.isFalse(yield* fs.exists(fresh))

      const kept = path.join(base, "kept")
      yield* fs.makeDirectory(kept)
      assert.match(yield* failure(createProject(kept, [app, unbornRepository])), /copy .*unborn/)
      assert.deepStrictEqual(yield* fs.readDirectory(kept), [])
    }),
  )

  test(
    "an interrupt during checkout (a slow smudge filter set in the environment, as a clone skips the source's config) removes only what the call created",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const sources = yield* scopedRealPathTempDirectory("vibest-sources-")
      const app = yield* repositoryWithOneCommitOnMain(sources, "app")

      const smudgeFilter = {
        "filter.slow.clean": "cat",
        "filter.slow.smudge": "sleep 30",
        "filter.slow.required": "true",
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          process.env.GIT_CONFIG_COUNT = String(Object.keys(smudgeFilter).length)
          Object.entries(smudgeFilter).forEach(([key, value], i) => {
            process.env[`GIT_CONFIG_KEY_${i}`] = key
            process.env[`GIT_CONFIG_VALUE_${i}`] = value
          })
        }),
        () =>
          Effect.sync(() => {
            delete process.env.GIT_CONFIG_COUNT
            Object.keys(smudgeFilter).forEach((_, i) => {
              delete process.env[`GIT_CONFIG_KEY_${i}`]
              delete process.env[`GIT_CONFIG_VALUE_${i}`]
            })
          }),
      )
      yield* fs.writeFileString(path.join(app, ".gitattributes"), "README.md filter=slow\n")
      yield* sh(app, "add", ".gitattributes")
      yield* sh(app, "commit", "-q", "-m", "slow")

      const waitFor = (file: string) =>
        Effect.gen(function* () {
          for (let i = 0; i < 250; i++) {
            if (yield* fs.exists(file)) return
            yield* TestClock.withLive(Effect.sleep("20 millis"))
          }

          return yield* Effect.die(new Error(`timed out waiting for ${file}`))
        })

      const fresh = path.join(yield* scopedRealPathTempDirectory("vibest-project-"), "fresh")
      const created = yield* Effect.forkChild(createProject(fresh, [app]))
      yield* waitFor(path.join(fresh, "app"))
      yield* Fiber.interrupt(created)
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(created)))
      assert.isFalse(yield* fs.exists(fresh))

      const kept = path.join(yield* scopedRealPathTempDirectory("vibest-project-"), "kept")
      yield* fs.makeDirectory(kept)
      const into = yield* Effect.forkChild(createProject(kept, [app]))
      yield* waitFor(path.join(kept, "app"))
      yield* Fiber.interrupt(into)
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(into)))
      assert.isTrue(yield* fs.exists(kept))
      assert.deepStrictEqual(yield* fs.readDirectory(kept), [])

      const root = path.join(yield* scopedRealPathTempDirectory("vibest-multi-"), "combo")
      yield* fs.makeDirectory(root)
      yield* fs.rename(app, path.join(root, "app"))
      const folders = (yield* listProjectRepositories(root))!
      const workspace = path.join(path.dirname(root), "ws")
      const trees = yield* Effect.forkChild(createIsolatedWorktrees(folders, workspace))
      yield* waitFor(path.join(workspace, "app"))
      yield* Fiber.interrupt(trees)
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(trees)))
      assert.isFalse(yield* fs.exists(workspace))
      assert.strictEqual(yield* sh(path.join(root, "app"), "branch", "--list", "vibest/*"), "")
    }),
    20_000,
  )

  test(
    "isolated worktrees are created detached, with no branch left behind",
    Effect.gen(function* () {
      const path = yield* Path.Path
      const parent = yield* scopedRealPathTempDirectory("vibest-multi-")
      const root = path.join(parent, "combo")
      const fs = yield* FileSystem.FileSystem
      yield* fs.makeDirectory(root)
      yield* repositoryWithOneCommitOnMain(root, "app")
      yield* repositoryWithOneCommitOnMain(root, "sdk")
      const folders = (yield* listProjectRepositories(root))!
      const workspace = path.join(parent, "ws")
      const made = yield* createIsolatedWorktrees(folders, workspace)
      assert.deepStrictEqual(made, [path.join(workspace, "app"), path.join(workspace, "sdk")])

      for (const folder of folders) {
        const wt = path.join(workspace, folder.name)
        assert.strictEqual(yield* sh(wt, "branch", "--show-current"), "")
        assert.strictEqual(yield* sh(folder.path, "branch", "--list", "vibest/*"), "")
        assert.strictEqual(yield* sh(wt, "rev-parse", "HEAD"), yield* sh(folder.path, "rev-parse", "HEAD"))
      }

      const fromWorkspace = yield* projectRoot(workspace)
      assert.strictEqual(fromWorkspace.root, root)
    }),
  )

  test(
    "a failed copy (a tracked file that is a directory in the folder) removes the worktrees this call created; a leftover branch name never blocks it",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const parent = yield* scopedRealPathTempDirectory("vibest-multi-")
      const root = path.join(parent, "combo")
      yield* fs.makeDirectory(root)
      const app = yield* repositoryWithOneCommitOnMain(root, "app")
      const sdk = yield* repositoryWithOneCommitOnMain(root, "sdk")
      yield* sh(sdk, "branch", "vibest/ab12")
      const kept = yield* sh(sdk, "rev-parse", "refs/heads/vibest/ab12")
      yield* fs.writeFileString(path.join(sdk, "cfg"), "file\n")
      yield* sh(sdk, "add", "cfg")
      yield* sh(sdk, "commit", "-q", "-m", "cfg")
      yield* fs.remove(path.join(sdk, "cfg"))
      yield* fs.makeDirectory(path.join(sdk, "cfg"))
      yield* fs.writeFileString(path.join(sdk, "cfg", "x"), "x\n")
      yield* fs.writeFileString(path.join(sdk, ".git", "info", "exclude"), "cfg/\n", { flag: "a" })
      yield* fs.writeFileString(path.join(sdk, ".worktreeinclude"), "cfg/x\n")
      const folders = (yield* listProjectRepositories(root))!
      const workspace = path.join(parent, "ws")
      assert.match(yield* failure(createIsolatedWorktrees(folders, workspace)), /ENOTDIR/)
      assert.isFalse(yield* fs.exists(workspace))
      assert.notInclude(yield* sh(app, "worktree", "list", "--porcelain"), workspace)
      assert.strictEqual(yield* sh(sdk, "rev-parse", "refs/heads/vibest/ab12"), kept)
      assert.strictEqual(yield* sh(app, "branch", "--list", "vibest/*"), "")
    }),
  )
})

layer(live)("git, the live layer: state, paths, included files and its worktree files", (it) => {
  const addWorktree = (repo: string) =>
    Effect.gen(function* () {
      const wt = (yield* Path.Path).join(yield* tempDirectory("vibest-wt-"), "w")
      yield* sh(repo, "worktree", "add", "-q", "--detach", wt)

      return wt
    })

  const policy = (repo: string, ignore: string, include?: string) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.writeFileString(`${repo}/.gitignore`, ignore)
      yield* sh(repo, "add", ".gitignore")
      yield* sh(repo, "commit", "-q", "-m", "ignore")

      if (include !== undefined) yield* fs.writeFileString(`${repo}/.worktreeinclude`, include)
    })

  const write = (file: string, content: string) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.makeDirectory((yield* Path.Path).dirname(file), { recursive: true })
      yield* fs.writeFileString(file, content)
    })

  it.effect(
    "project move keeps the id and repairs vibest's worktrees, not the user's; an unknown old directory, an old directory that still exists and a project already at the new place are refused; an unknown root is a new project",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-move-")
        const file = path.join(dir, "vibest.db")
        const home = path.join(dir, "home")
        yield* Effect.gen(function* () {
          const db = { project: yield* ProjectStore.Service, session: yield* SessionStore.Service }
          const layout = yield* Layout

          const resolve = (directory: string) =>
            Effect.flatMap(locateProject(directory), (located) => resolveProject(db.project, located))

          const move = (directory: string, from: string) =>
            Effect.flatMap(locateProject(directory), (located) => moveProjectHere(db.project, located, from))

          const refusal = (directory: string, from: string) =>
            Effect.map(Effect.flip(move(directory, from)), (e) =>
              Predicate.isTagged(e, "ProjectMoveRefused") ? e.message : e._tag,
            )

          const repo = path.join(dir, "a", "repo")
          yield* fs.makeDirectory(repo, { recursive: true })
          yield* sh(repo, "init", "-q", "-b", "main")
          yield* sh(repo, "commit", "-q", "--allow-empty", "-m", "i")
          yield* sh(repo, "remote", "add", "origin", "git@github.com:O/R.git")
          const first = yield* resolve(repo)
          const gitMoveA = "ses_aaaaaaaaaaaaGitMoveSessA01"
          const gitMoveB = "ses_bbbbbbbbbbbbGitMoveSessB01"
          const gitMoveC = "ses_ccccccccccccGitMoveSessC01"
          const projectId = Project.Id.make(first.id)
          yield* db.session.insertSession(session(gitMoveA), projectId, { cwd: repo })
          yield* db.session.insertSession(session(gitMoveB), projectId, {
            cwd: `${repo}/sub`,
          })
          yield* db.session.insertSession(session(gitMoveC), projectId, {
            cwd: `${repo}-other`,
          })
          const ours = layout.allocationWorktree("repo", "ab12")
          yield* fs.makeDirectory(path.dirname(ours), { recursive: true })
          yield* sh(repo, "worktree", "add", "-q", "--detach", ours)
          const theirs = path.join(dir, "theirs")
          yield* sh(repo, "worktree", "add", "-q", "--detach", theirs)
          const theirsGit = yield* fs.readFileString(path.join(theirs, ".git"))
          const copy = path.join(dir, "copy")
          yield* sh(dir, "clone", "-q", repo, copy)
          yield* sh(copy, "remote", "set-url", "origin", "git@github.com:O/R.git")
          assert.notStrictEqual((yield* resolve(copy)).id, first.id)
          assert.include(yield* refusal(copy, path.join(dir, "nowhere")), "no project is recorded at")
          assert.include(yield* refusal(copy, repo), "already recorded")
          const plain = path.join(dir, "plain")
          yield* fs.makeDirectory(plain)
          yield* sh(plain, "init", "-q", "-b", "main")
          assert.include(yield* refusal(plain, copy), "still exists")
          const moved = path.join(dir, "b", "repo")
          yield* fs.makeDirectory(path.dirname(moved))
          yield* fs.rename(repo, moved)
          assert.isUndefined(yield* db.project.projectAt(moved))
          const done = yield* move(moved, repo)
          assert.deepStrictEqual(done, {
            id: first.id,
            directory: moved,
            from: repo,
            repaired: [ours],
            manual: [`git -C ${moved} worktree repair ${theirs}`],
          })
          assert.deepStrictEqual(yield* db.project.projectAt(moved), {
            id: first.id,
            directory: moved,
            archivedAt: null,
          })
          assert.strictEqual(yield* db.session.sessionDirectory(gitMoveA), moved)
          assert.strictEqual(yield* db.session.sessionDirectory(gitMoveB), `${moved}/sub`)
          assert.strictEqual(yield* db.session.sessionDirectory(gitMoveC), `${repo}-other`)
          assert.strictEqual(yield* sh(ours, "rev-parse", "--show-toplevel"), yield* fs.realPath(ours))
          assert.strictEqual(yield* fs.readFileString(path.join(theirs, ".git")), theirsGit)
          const again = path.join(dir, "c")
          yield* fs.rename(moved, again)
          const other = yield* resolve(again)
          assert.notStrictEqual(other.id, first.id)
          assert.strictEqual(yield* db.project.projectDirectory(first.id), moved)
        }).pipe(Effect.provide(database(file)), Effect.provide(Layer.effect(Layout, Layout.make(home))))
      }),
  )

  it.effect("project move finds the recorded project through a symlinked spelling of a parent that moved too", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* tempDirectory("vibest-move-")
      const home = path.join(dir, "home")
      yield* Effect.gen(function* () {
        const db = { project: yield* ProjectStore.Service, session: yield* SessionStore.Service }
        const physical = yield* fs.realPath(dir).pipe(Effect.map((real) => path.join(real, "physical")))
        const repo = path.join(physical, "parent", "repo")
        yield* fs.makeDirectory(repo, { recursive: true })
        yield* sh(repo, "init", "-q", "-b", "main")
        const first = yield* Effect.flatMap(locateProject(repo), (located) => resolveProject(db.project, located))
        const alias = path.join(dir, "alias")
        yield* fs.symlink(physical, alias)
        const moved = path.join(dir, "elsewhere", "repo")
        yield* fs.makeDirectory(path.dirname(moved))
        yield* fs.rename(path.join(physical, "parent", "repo"), moved)
        yield* fs.rename(path.join(physical, "parent"), path.join(physical, "moved-parent"))

        const done = yield* Effect.flatMap(locateProject(moved), (located) =>
          moveProjectHere(db.project, located, path.join(alias, "parent", "repo")),
        )

        assert.strictEqual(done.id, first.id)
        assert.strictEqual(done.from, repo)
      }).pipe(
        Effect.provide(database(path.join(dir, "vibest.db"))),
        Effect.provide(Layer.effect(Layout, Layout.make(home))),
      )
    }),
  )

  it.effect(
    "a move cut off before it is recorded leaves vibest's worktrees repaired and the project where it was; running it again moves it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-move-")
        yield* Effect.gen(function* () {
          const db = { project: yield* ProjectStore.Service, session: yield* SessionStore.Service }
          const layout = yield* Layout

          const resolve = (directory: string) =>
            Effect.flatMap(locateProject(directory), (located) => resolveProject(db.project, located))

          const move = (directory: string, from: string, through = db.project) =>
            Effect.flatMap(locateProject(directory), (located) => moveProjectHere(through, located, from))

          const repo = path.join(dir, "a", "repo")
          yield* fs.makeDirectory(repo, { recursive: true })
          yield* sh(repo, "init", "-q", "-b", "main")
          yield* sh(repo, "commit", "-q", "--allow-empty", "-m", "i")
          yield* sh(repo, "remote", "add", "origin", "git@github.com:O/R.git")
          const first = yield* resolve(repo)
          const ours = layout.allocationWorktree("repo", "ab12")
          yield* fs.makeDirectory(path.dirname(ours), { recursive: true })
          yield* sh(repo, "worktree", "add", "-q", "--detach", ours)
          const moved = path.join(dir, "b", "repo")
          yield* fs.makeDirectory(path.dirname(moved))
          yield* fs.rename(repo, moved)
          const dyingProject = { ...db.project, moveProject: () => Effect.die("vibestd stopped") }
          assert.isTrue(Exit.isFailure(yield* Effect.exit(move(moved, repo, dyingProject))))
          assert.strictEqual(yield* sh(ours, "rev-parse", "--show-toplevel"), yield* fs.realPath(ours))
          assert.strictEqual(yield* db.project.projectDirectory(first.id), repo)
          const done = yield* move(moved, repo)
          assert.deepStrictEqual([done.from, done.repaired, done.manual], [repo, [], []])
          assert.deepStrictEqual(yield* db.project.projectAt(moved), {
            id: first.id,
            directory: moved,
            archivedAt: null,
          })
        }).pipe(
          Effect.provide(database(path.join(dir, "vibest.db"))),
          Effect.provide(Layer.effect(Layout, Layout.make(path.join(dir, "home")))),
        )
      }),
  )

  it.effect("git errors carry stderr", () =>
    Effect.gen(function* () {
      const dir = yield* tempDirectory("vibest-nogit-")
      const error = yield* Effect.flip(Git.Service.use((git) => git.topLevel(dir)))
      assert.include(error.message, "not a git repository")
    }),
  )

  it.effect("detached worktree: copied files are not dirt; loose commits and edits are not saved; a branch is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const repo = yield* makeRepository
      const wt = path.join(yield* tempDirectory("vibest-wt-"), "w")
      yield* sh(repo, "worktree", "add", "-q", "--detach", wt)
      assert.strictEqual(yield* sh(wt, "branch", "--show-current"), "")
      yield* fs.writeFileString(path.join(repo, ".worktreeinclude"), "local.env\n")
      yield* fs.writeFileString(path.join(repo, ".git", "info", "exclude"), "local.env\n", { flag: "a" })
      yield* fs.writeFileString(path.join(repo, "local.env"), "K=1\n")
      assert.deepStrictEqual(yield* copyIncluded(repo, wt), ["local.env"])
      assert.deepStrictEqual(yield* gitState(wt), { branch: "", pushed: false, saved: true, why: "" })

      yield* fs.writeFileString(path.join(wt, "x.txt"), "x")
      assert.strictEqual((yield* gitState(wt))!.why, "uncommitted changes")
      yield* sh(wt, "add", "x.txt")
      yield* sh(wt, "commit", "-q", "-m", "x")
      assert.strictEqual((yield* gitState(wt))!.why, "commits not on any branch")
      yield* sh(wt, "switch", "-q", "-c", "feat/x")
      assert.deepStrictEqual(yield* gitState(wt), { branch: "feat/x", pushed: false, saved: true, why: "" })
      assert.isUndefined(yield* gitState(path.join(wt, "gone")))
    }),
  )

  it.effect(
    "a linked worktree of a bare repository is not in a project: the store holding the bare repository is no repository",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path
        const repo = yield* makeRepository
        const stores = yield* tempDirectory("vibest-stores-")
        const bare = path.join(stores, "example.git")
        yield* sh(stores, "clone", "-q", "--bare", repo, bare)
        const worktree = path.join(yield* tempDirectory("vibest-bare-wt-"), "w")
        yield* sh(bare, "worktree", "add", "-q", "--detach", worktree)
        assert.strictEqual((yield* Effect.flip(locateProject(worktree)))._tag, "NotInRepository")
      }),
  )

  it.effect("a file is not a git cwd; a symlink to a directory still is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const repo = yield* makeRepository
      const file = path.join(yield* tempDirectory("vibest-file-"), "leaf")
      yield* fs.writeFileString(file, "x\n")
      assert.isUndefined(yield* gitState(file))
      assert.strictEqual((yield* Effect.flip(mainCheckout(file)))._tag, "NotInRepository")
      const fileLink = path.join(yield* tempDirectory("vibest-flink-"), "f")
      yield* fs.symlink(file, fileLink)
      assert.isUndefined(yield* gitState(fileLink))
      const link = path.join(yield* tempDirectory("vibest-dlink-"), "repo")
      yield* fs.symlink(repo, link)
      assert.strictEqual(yield* mainCheckout(link), yield* mainCheckout(repo))
      assert.ok(yield* gitState(link))
    }),
  )

  it.effect(
    "copyIncluded: .worktreeinclude matches that git ignores, by git's own rules; nothing else; repeatable; without it nothing is copied",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const repo = yield* makeRepository
        yield* write(`${repo}/tracked.txt`, "committed\n")
        yield* sh(repo, "add", "tracked.txt")
        yield* policy(
          repo,
          ".claude/settings.local.json\n.claude/worktrees/\n.env*\ncache/\nlogs/*\nodd*\n",
          "# local config\n.claude/\n.env.local\nCLAUDE.md\ncache/\n!cache/b\nlogs/*\n!logs/keep.log\ntracked.txt\nodd*\n",
        )
        yield* write(`${repo}/tracked.txt`, "edited in the main checkout\n")

        for (const f of [
          ".claude/settings.local.json",
          ".claude/notes.md",
          ".env.local",
          ".env.other",
          "cache/a",
          "cache/b",
          "logs/a.log",
          "logs/keep.log",
          "odd\nname",
          "odd name ",
        ])
          yield* write(`${repo}/${f}`, `${f}\n`)
        yield* sh(repo, "worktree", "add", "-q", "--detach", `${repo}/.claude/worktrees/sample`)
        yield* sh(repo, "init", "-q", `${repo}/.claude/nested`)
        yield* write(`${repo}/.claude/nested/f`, "n\n")
        const exclude = yield* fs.readFileString(`${repo}/.git/info/exclude`)

        const selected = [
          ".claude/settings.local.json",
          ".env.local",
          "cache/a",
          "cache/b",
          "logs/a.log",
          "odd\nname",
          "odd name ",
        ]

        const wt = yield* addWorktree(repo)
        assert.sameMembers(yield* copyIncluded(repo, wt), selected)

        for (const f of selected) assert.strictEqual(yield* fs.readFileString(`${wt}/${f}`), `${f}\n`)

        for (const f of [
          "CLAUDE.md",
          ".claude/notes.md",
          ".env.other",
          "logs/keep.log",
          ".claude/worktrees",
          ".claude/nested",
        ])
          assert.isFalse(yield* fs.exists(`${wt}/${f}`), f)
        assert.strictEqual(yield* fs.readFileString(`${wt}/tracked.txt`), "committed\n")
        assert.strictEqual(yield* sh(wt, "status", "--porcelain"), "")
        assert.strictEqual(yield* fs.readFileString(`${repo}/.git/info/exclude`), exclude)
        assert.deepStrictEqual(yield* copyIncluded(repo, wt), [])
        assert.sameMembers(yield* copyIncluded(repo, yield* addWorktree(repo)), selected)
        assert.strictEqual(yield* fs.readFileString(`${repo}/.git/info/exclude`), exclude)
        yield* fs.remove(`${repo}/.worktreeinclude`)
        const without = yield* addWorktree(repo)
        assert.deepStrictEqual(yield* copyIncluded(repo, without), [])

        for (const f of [".claude", ".env.local", "cache"]) assert.isFalse(yield* fs.exists(`${without}/${f}`), f)
      }),
  )

  it.effect(
    "worktree changes of one repository never run at once: 16 worktrees added, then removed, at the same time, 20 rounds",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path
        const git = yield* Git.Service
        const repo = yield* makeRepository
        const parent = yield* tempDirectory("vibest-wt-race-")

        for (let round = 0; round < 20; round++) {
          const trees = Array.from({ length: 16 }, (_, i) => path.join(parent, `r${round}-${i}`))
          yield* Effect.forEach(trees, (wt) => git.addWorktree(repo, wt), { concurrency: "unbounded" })
          yield* Effect.forEach(trees, (wt) => git.removeWorktree(repo, wt), { concurrency: "unbounded" })
        }
      }),
    60_000,
  )

  const overlapping = (first: (git: Git.Interface) => Effect.Effect<unknown, unknown>, second: typeof first) =>
    Effect.gen(function* () {
      const base = yield* ChildProcessSpawner.ChildProcessSpawner
      const second$ = yield* Deferred.make<void>()
      let inFlight = 0
      let most = 0
      let gated = false

      const gate = ChildProcessSpawner.make((command) => {
        if (!ChildProcess.isStandardCommand(command) || !command.args.includes("worktree")) return base.spawn(command)
        const hold = !gated
        gated = true

        return Effect.acquireRelease(
          Effect.sync(() => {
            most = Math.max(most, ++inFlight)

            if (inFlight > 1) Deferred.doneUnsafe(second$, Exit.void)
          }),
          () => Effect.sync(() => void inFlight--),
        ).pipe(
          Effect.andThen(
            hold ? TestClock.withLive(Deferred.await(second$).pipe(Effect.timeoutOption("1 second"))) : Effect.void,
          ),
          Effect.andThen(base.spawn(command)),
        )
      })

      yield* Effect.all([Git.Service.use(first), Git.Service.use(second)], { concurrency: "unbounded" }).pipe(
        Effect.provide(
          Layer.fresh(Git.layer).pipe(Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, gate))),
        ),
      )

      return most
    })

  it.effect("a worktree list waits for a worktree add of the same repository; a list outside a repository fails", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path
      const git = yield* Git.Service
      const repo = yield* makeRepository
      const parent = yield* tempDirectory("vibest-wt-list-")
      const added = path.join(parent, "added")

      assert.strictEqual(
        yield* overlapping(
          (g) => g.addWorktree(repo, added),
          (g) => g.linkedWorktrees(repo),
        ),
        1,
      )
      assert.deepStrictEqual(yield* git.linkedWorktrees(repo), [added])
      assert.strictEqual((yield* Effect.flip(git.linkedWorktrees(parent)))._tag, "GitError")
    }),
  )

  it.effect(
    "one lock per repository: a change through a symlinked root or through a linked worktree waits for one through the root",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const git = yield* Git.Service
        const repo = yield* makeRepository
        const parent = yield* tempDirectory("vibest-wt-key-")
        const alias = path.join(parent, "alias")
        yield* fs.symlink(repo, alias)
        const linked = path.join(parent, "linked")
        yield* git.addWorktree(repo, linked)

        assert.strictEqual(
          yield* overlapping(
            (g) => g.addWorktree(repo, path.join(parent, "a")),
            (g) => g.addWorktree(alias, path.join(parent, "b")),
          ),
          1,
        )
        assert.strictEqual(
          yield* overlapping(
            (g) => g.addWorktree(repo, path.join(parent, "c")),
            (g) => g.addWorktree(linked, path.join(parent, "d")),
          ),
          1,
        )
      }),
  )

  it.effect("copyIncluded: only what git ignores both in the main checkout and in the new worktree is copied", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const repo = yield* makeRepository
      const files = ["committed.env", "shared.dat", "abs.dat", "local.env", "sub/secret.txt", "rel.dat", "inverse.env"]
      yield* policy(repo, "committed.env\ninverse.env\n", files.join("\n") + "\n")
      yield* fs.writeFileString(`${repo}/.gitignore`, "committed.env\nlocal.env\n")
      yield* write(`${repo}/sub/.gitignore`, "secret.txt\n")
      yield* write(`${repo}/rel-exclude`, "rel.dat\n")
      yield* sh(repo, "config", "core.excludesFile", "rel-exclude")
      yield* fs.writeFileString(
        `${repo}/.git/info/exclude`,
        (yield* fs.readFileString(`${repo}/.git/info/exclude`)) + "shared.dat\n",
      )

      for (const f of files) yield* write(`${repo}/${f}`, `${f}\n`)
      const wt = yield* addWorktree(repo)
      assert.sameMembers(yield* copyIncluded(repo, wt), ["committed.env", "shared.dat"])
      assert.strictEqual(yield* sh(wt, "status", "--porcelain", "--untracked-files=all"), "")
      const absoluteExcludes = `${yield* tempDirectory("vibest-excludes-")}/excludes`
      yield* fs.writeFileString(absoluteExcludes, "abs.dat\n")
      yield* sh(repo, "config", "core.excludesFile", absoluteExcludes)
      const wt2 = yield* addWorktree(repo)
      assert.sameMembers(yield* copyIncluded(repo, wt2), ["committed.env", "shared.dat", "abs.dat"])
      assert.strictEqual(yield* sh(wt2, "status", "--porcelain", "--untracked-files=all"), "")
    }),
  )

  it.effect(
    "bounded git concurrency: 6 multi-repo worktrees x 10 real git repos runs in parallel, stays within GIT_CONCURRENCY, and finishes under 15s",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const baseSpawner = yield* ChildProcessSpawner.ChildProcessSpawner
        let inFlight = 0
        let maxInFlight = 0

        const countingSpawner = ChildProcessSpawner.make((command) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              maxInFlight = Math.max(maxInFlight, ++inFlight)
            }),
            () => Effect.sync(() => void inFlight--),
          ).pipe(Effect.andThen(baseSpawner.spawn(command))),
        )

        const projectDir = yield* tempDirectory("vibest-bench-project-")
        const names = Array.from({ length: 10 }, (_, i) => `repo-${String(i).padStart(2, "0")}`)

        const repos = yield* Effect.forEach(
          names,
          (name) =>
            repositoryWithOneCommitOnMain(projectDir, name).pipe(Effect.map((repoPath) => ({ name, path: repoPath }))),
          { concurrency: 8 },
        )

        const workspacesRoot = yield* tempDirectory("vibest-bench-workspaces-")

        const workspaces = yield* Effect.forEach(
          Array.from({ length: 6 }, (_, i) => path.join(workspacesRoot, `session-${i}`)),
          (ws) => createIsolatedWorktrees(repos, ws).pipe(Effect.as(ws)),
        )

        yield* fs.writeFileString(path.join(workspaces[0]!, "repo-03", "dirty.txt"), "modified\n")
        inFlight = 0
        maxInFlight = 0
        const startedAt = Date.now()

        const results = yield* Effect.forEach(
          workspaces,
          (ws) =>
            Effect.gen(function* () {
              const git = yield* workspaceGit(ws)
              const root = yield* projectRoot(ws)

              return { git, root: root.root }
            }),
          { concurrency: 8 },
        ).pipe(
          Effect.provide(
            Layer.fresh(Git.layer).pipe(
              Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, countingSpawner)),
            ),
          ),
        )

        const elapsedMs = Date.now() - startedAt
        assert.strictEqual(results.length, 6)
        assert.isAbove(maxInFlight, 1, `expected concurrent git processes, got max ${maxInFlight}`)
        assert.isAtMost(maxInFlight, GIT_CONCURRENCY, `exceeded GIT_CONCURRENCY (${GIT_CONCURRENCY}): ${maxInFlight}`)
        assert.isBelow(elapsedMs, 15_000, `6x10 multi-repo listing took ${elapsedMs}ms (>= 15000ms)`)

        for (let i = 0; i < results.length; i++) {
          const entry = results[i]!
          assert.strictEqual(entry.root, projectDir)
          assert.isDefined(entry.git)
          assert.deepStrictEqual(
            entry.git!.map((r) => r.name),
            names,
          )
          const repo03 = entry.git!.find((r) => r.name === "repo-03")!
          assert.strictEqual(repo03.saved, i !== 0)
          assert.strictEqual(repo03.why, i === 0 ? "uncommitted changes" : "")
        }
      }),
    30_000,
  )
})
