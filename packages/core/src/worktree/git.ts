import { Host } from "@vibest/plugin/host"
import { NotInRepository } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Predicate,
  Schema,
  Semaphore,
  Stream,
} from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { PlatformNode } from "../effect/platform.ts"
import { parseRemote, projectRemotes, rankedRemotes } from "../project/repository-url.ts"

export * as Git from "./git.ts"

const GIT_CONCURRENCY = 16
const BACKGROUND_CONCURRENCY = 2
export const ARCHIVE_DAYS = 90

export class GitError extends Schema.TaggedError<GitError>()("GitError", {
  args: Schema.Array(Schema.String),
  message: Schema.String,
  action: Schema.optionalKey(Schema.String),
}) {}

const SHA = /^[0-9a-f]{7,64}$/

export interface GitState {
  readonly branch: string
  readonly pushed: boolean
  readonly saved: boolean
  readonly why: string
}

export interface RepositoryCopy {
  readonly source: string
  readonly dest: string
  readonly branch: string
  readonly origin: string | undefined
}

export type RemoteOrder = "ranked" | "project"

export interface GitInspection {
  readonly mainCheckout: string
  readonly isMainCheckout: boolean
  readonly remoteUrl: (order?: RemoteOrder) => Effect.Effect<string | undefined>
}

export interface Interface {
  readonly inspect: (dir: string) => Effect.Effect<GitInspection, NotInRepository>
  readonly mainCheckout: (dir: string) => Effect.Effect<string, NotInRepository>
  readonly topLevel: (dir: string) => Effect.Effect<string, GitError>
  readonly insideWorkTree: (dir: string) => Effect.Effect<boolean>
  readonly isMainCheckout: (dir: string) => Effect.Effect<boolean>
  readonly originUrl: (dir: string) => Effect.Effect<string | undefined>
  readonly remoteUrl: (dir: string, order?: RemoteOrder) => Effect.Effect<string | undefined>
  readonly currentBranch: (dir: string) => Effect.Effect<string, GitError>
  readonly uncommitted: (dir: string) => Effect.Effect<ReadonlyArray<string>, GitError>
  readonly copyRepository: (copy: RepositoryCopy) => Effect.Effect<void, GitError>
  readonly clone: (url: string, dest: string) => Stream.Stream<string, GitError>
  readonly addWorktree: (root: string, path: string, commit?: string) => Effect.Effect<void, GitError>
  readonly head: (dir: string) => Effect.Effect<string, GitError>
  readonly startCommit: (root: string, base: string) => Effect.Effect<string, GitError>
  readonly hasCommit: (dir: string, commit: string) => Effect.Effect<boolean>
  readonly removeWorktree: (root: string, path: string) => Effect.Effect<void, GitError>
  readonly archiveWorktree: (
    root: string,
    path: string,
    sessionId: string,
  ) => Effect.Effect<string | undefined, GitError>
  readonly linkedWorktrees: (root: string) => Effect.Effect<ReadonlyArray<string>, GitError>
  readonly includedFiles: (root: string) => Effect.Effect<ReadonlyArray<string>, GitError | PlatformError.PlatformError>
  readonly ignored: (cwd: string, paths: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, GitError>
  readonly state: (worktree: string) => Effect.Effect<GitState | undefined, PlatformError.PlatformError>
}

export const directoryAt = (fs: FileSystem.FileSystem, p: string) =>
  fs.stat(p).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)),
    Effect.map((info) => (info === undefined || info.type !== "Directory" ? undefined : p)),
  )

export class Service extends Context.Service<Service, Interface>()("@vibest/Git") {}

export const InBackground = Context.Reference<boolean>("@vibest/Git/InBackground", { defaultValue: () => false })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const gitSemaphore = yield* Semaphore.make(GIT_CONCURRENCY)
    const background = yield* Semaphore.make(BACKGROUND_CONCURRENCY)
    const worktreeLocks = new Map<string, Semaphore.Semaphore>()

    const inTurn = <A, E, R>(command: Effect.Effect<A, E, R>) =>
      Effect.flatMap(InBackground, (behind) =>
        behind ? command.pipe(gitSemaphore.withPermit, background.withPermit) : gitSemaphore.withPermit(command),
      )

    const runGit = (
      cwd: string,
      args: ReadonlyArray<string>,
      { input, ok = [0], index }: { input?: string; ok?: ReadonlyArray<number>; index?: string } = {},
    ) =>
      inTurn(
        Host.capture("git", ["--no-optional-locks", ...args], {
          cwd,
          env: { GIT_TERMINAL_PROMPT: "0", ...(index && { GIT_INDEX_FILE: index }) },
          extendEnv: true,
          ...(input !== undefined && { stdin: Stream.make(new TextEncoder().encode(input)) }),
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.flatMap((run) =>
            run === undefined
              ? Effect.die("Host.capture without a timeout returned undefined")
              : ok.includes(run.exitCode)
                ? Effect.succeed(run.stdout)
                : Effect.fail(new GitError({ args, message: run.stderr.trim() || `exit ${run.exitCode}` })),
          ),
        ),
      )

    const gitRaw = (...[cwd, args, options]: Parameters<typeof runGit>) =>
      runGit(cwd, args, options).pipe(
        Effect.catchTag("PlatformError", (e) => Effect.fail(new GitError({ args, message: e.message }))),
      )

    const git = (cwd: string, ...args: string[]) => gitRaw(cwd, args).pipe(Effect.map((out) => out.trim()))
    const tryGit = (cwd: string, ...args: string[]) => git(cwd, ...args).pipe(Effect.orElseSucceed(() => undefined))

    const gitDirectory = (p: string) => directoryAt(fs, p)

    const oneWorktreeChangeAtATime =
      (root: string) =>
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const common = yield* git(root, "rev-parse", "--path-format=absolute", "--git-common-dir")

          const key = yield* fs
            .realPath(common)
            .pipe(Effect.mapError((e) => new GitError({ args: ["rev-parse", "--git-common-dir"], message: e.message })))

          const lock = worktreeLocks.get(key) ?? Semaphore.makeUnsafe(1)
          worktreeLocks.set(key, lock)

          return yield* lock.withPermit(effect)
        })

    const nul = (out: string) => out.split("\0").filter(Boolean)

    const ignored = Effect.fn("Git.ignored")((cwd: string, paths: ReadonlyArray<string>) =>
      paths.length === 0
        ? Effect.succeed([])
        : gitRaw(cwd, ["check-ignore", "-z", "--stdin"], {
            input: paths.map((f) => `${f}\0`).join(""),
            ok: [0, 1],
          }).pipe(Effect.map(nul)),
    )

    const noHooks = ["-c", "core.hooksPath=/dev/null"]

    const containingBranch = (worktree: string) =>
      git(worktree, "for-each-ref", "--count=1", "--contains", "HEAD", "refs/heads", "refs/remotes")

    const snapshot = (worktree: string, sessionId: string) =>
      Effect.gen(function* () {
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "vibest-archive-" })
        const index = path.join(directory, "index")
        const stage = (...args: string[]) => gitRaw(worktree, [...noHooks, ...args], { index })
        yield* stage("read-tree", "HEAD")
        yield* stage("add", "-A")
        const changes = yield* stage("diff-index", "--raw", "--no-renames", "--ignore-submodules=none", "HEAD", "--")

        if (/^:\d+ 160000 /m.test(changes))
          return yield* new GitError({ args: ["add", "-A"], message: "a nested Git repository cannot be saved" })

        const tree = (yield* stage("write-tree")).trim()
        const identity = yield* tryGit(worktree, "-c", "user.useConfigOnly=true", "var", "GIT_AUTHOR_IDENT")
        const fallback = identity ? [] : ["-c", "user.name=Vibest", "-c", "user.email=vibest@localhost"]

        return yield* git(
          worktree,
          ...noHooks,
          ...fallback,
          "commit-tree",
          "--no-gpg-sign",
          tree,
          "-p",
          "HEAD",
          "-m",
          `Archive ${sessionId}`,
        )
      }).pipe(
        Effect.scoped,
        Effect.catchTag("PlatformError", (e) => Effect.fail(new GitError({ args: ["read-tree"], message: e.message }))),
      )

    const refuse = (path: string, message: string, action = "") => new NotInRepository({ path, message, action })

    const whyNoCheckout = Effect.fn("Git.whyNoCheckout")(function* (
      dir: string,
      e: GitError | PlatformError.PlatformError,
    ) {
      yield* fs.readDirectory(dir)

      if (Predicate.isTagged(e, "PlatformError") && Predicate.isTagged(e.reason, "NotFound"))
        return yield* refuse(dir, "Git is not installed", "Install Git, then run it again.")

      if (!e.message.startsWith("fatal: not a git repository"))
        return yield* refuse(dir, `Git failed in ${dir}: ${e.message.replace(/^fatal: /, "")}`)
      const leftover = path.join(dir, ".git")

      if (yield* fs.exists(leftover))
        return yield* refuse(
          dir,
          `Git says ${leftover} is not a repository`,
          "Repair it, or move it away to use the folder without Git.",
        )

      return yield* new NotInRepository({ path: dir })
    })

    const revParseCheckout = (dir: string) =>
      runGit(dir, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"]).pipe(
        Effect.catch((e) => whyNoCheckout(dir, e)),
        Effect.map((out) => {
          const [top = "", gitDir, common = ""] = out.trim().split("\n")
          const isMain = gitDir !== "" && gitDir === common

          return { mainCheckout: isMain ? top : path.dirname(common), isMainCheckout: isMain }
        }),
      )

    const remoteReader = (dir: string) => {
      let config: string | undefined
      const urls = new Map<string, string | undefined>()

      return (order: RemoteOrder = "ranked") =>
        Effect.gen(function* () {
          if (config === undefined)
            config = (yield* tryGit(dir, "config", "--get-regexp", "^remote\\..*\\.(url|gh-resolved)$")) ?? ""

          for (const name of order === "project" ? projectRemotes(config) : rankedRemotes(config)) {
            if (!urls.has(name)) urls.set(name, yield* tryGit(dir, "remote", "get-url", name))
            const url = urls.get(name)

            if (url !== undefined && parseRemote(url) !== undefined) return url
          }

          return undefined
        })
    }

    const inspect: Interface["inspect"] = Effect.fn("Git.inspect")(
      function* (dir) {
        if ((yield* gitDirectory(dir)) === undefined) return yield* refuse(dir, `There is no folder ${dir}`)
        const checkout = yield* revParseCheckout(dir)

        return { ...checkout, remoteUrl: remoteReader(checkout.mainCheckout) } satisfies GitInspection
      },
      (effect, dir) =>
        effect.pipe(
          Effect.catchReason("PlatformError", "PermissionDenied", () => refuse(dir, `Vibest may not read ${dir}`)),
          Effect.catchTag("PlatformError", (e) => Effect.die(e)),
        ),
    )

    return Service.of({
      inspect,
      mainCheckout: Effect.fn("Git.mainCheckout")((dir) => Effect.map(inspect(dir), (info) => info.mainCheckout)),
      topLevel: Effect.fn("Git.topLevel")((dir) => git(dir, "rev-parse", "--show-toplevel")),
      insideWorkTree: Effect.fn("Git.insideWorkTree")((dir) =>
        git(dir, "rev-parse", "--is-inside-work-tree").pipe(
          Effect.map((out) => out === "true"),
          Effect.orElseSucceed(() => false),
        ),
      ),
      isMainCheckout: Effect.fn("Git.isMainCheckout")((dir) =>
        git(dir, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").pipe(
          Effect.map((out) => {
            const [gitDir, common = ""] = out.split("\n")

            return gitDir !== "" && gitDir === common
          }),
          Effect.orElseSucceed(() => false),
        ),
      ),
      originUrl: Effect.fn("Git.originUrl")((dir) =>
        tryGit(dir, "config", "--get", "remote.origin.url").pipe(Effect.map((url) => url || undefined)),
      ),
      remoteUrl: Effect.fn("Git.remoteUrl")((dir, order = "ranked") => remoteReader(dir)(order)),
      currentBranch: Effect.fn("Git.currentBranch")((dir) => git(dir, "branch", "--show-current")),
      uncommitted: Effect.fn("Git.uncommitted")((dir) =>
        git(dir, "status", "--porcelain", "--branch", "--untracked-files=all").pipe(
          Effect.map((status) => status.split("\n").slice(1).filter(Boolean)),
        ),
      ),
      clone: (url, dest) => {
        const args = ["clone", "--progress", "--", url, dest]

        return Stream.unwrap(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make("git", args, { env: { GIT_TERMINAL_PROMPT: "0" }, extendEnv: true }),
            )

            let last = ""

            const lines = Stream.decodeText(handle.stderr).pipe(
              Stream.map((text) => text.replaceAll("\r", "\n")),
              Stream.splitLines,
              Stream.map((line) => line.trim()),
              Stream.filter((line) => line !== ""),
              Stream.tap((line) => Effect.sync(() => (last = line))),
            )

            const ended = Stream.unwrap(
              Effect.map(handle.exitCode, (code) =>
                code === 0 ? Stream.empty : Stream.fail(new GitError({ args, message: last || `exit ${code}` })),
              ),
            )

            return Stream.concat(lines, ended)
          }),
        ).pipe(Stream.catchTag("PlatformError", (e) => Stream.fail(new GitError({ args, message: e.message }))))
      },
      copyRepository: Effect.fn("Git.copyRepository")(function* ({ source, dest, branch, origin }) {
        yield* git(source, "clone", "--quiet", "--no-hardlinks", "--branch", branch, "--", source, dest)
        yield* git(dest, "remote", "remove", "origin")

        if (origin === undefined) return
        yield* git(dest, "remote", "add", "origin", origin)
        yield* git(
          dest,
          "fetch",
          "--quiet",
          "--no-tags",
          "--",
          source,
          "+refs/remotes/origin/*:refs/remotes/origin/*",
          "^refs/remotes/origin/HEAD",
        )
        const head = yield* tryGit(source, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")

        if (head?.startsWith("origin/"))
          yield* tryGit(dest, "remote", "set-head", "origin", head.slice("origin/".length))

        if ((yield* tryGit(source, "config", "--get", `branch.${branch}.remote`)) !== "origin") return
        const merge = yield* tryGit(source, "config", "--get", `branch.${branch}.merge`)

        if (!merge) return
        yield* git(dest, "config", `branch.${branch}.remote`, "origin")
        yield* git(dest, "config", `branch.${branch}.merge`, merge)
      }),
      addWorktree: Effect.fn("Git.addWorktree")((root, worktree, commit) =>
        git(
          root,
          "-c",
          "checkout.workers=0",
          "worktree",
          "add",
          "--detach",
          worktree,
          ...(commit === undefined ? [] : [commit]),
        ).pipe(
          Effect.asVoid,
          oneWorktreeChangeAtATime(root),
          Effect.catchTag("GitError", (e) =>
            Effect.flatMap(tryGit(root, "rev-parse", "--verify", "--quiet", "HEAD"), (head) =>
              Effect.fail(
                head === undefined
                  ? new GitError({
                      args: e.args,
                      message: `${root} has no commit yet`,
                      action: "Make one, then run vibest again.",
                    })
                  : e,
              ),
            ),
          ),
        ),
      ),
      head: Effect.fn("Git.head")((dir) => git(dir, "rev-parse", "HEAD")),
      startCommit: Effect.fn("Git.startCommit")(function* (root, base) {
        const [remote] = (yield* git(root, "remote"))
          .split("\n")
          .filter((name) => name !== "" && base.startsWith(`${name}/`))
          .sort((a, b) => b.length - a.length)

        const revision = remote === undefined ? base : `refs/remotes/${base}`

        if (remote !== undefined)
          yield* git(
            root,
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-write-fetch-head",
            "--",
            remote,
            `+refs/heads/${base.slice(remote.length + 1)}:${revision}`,
          ).pipe(oneWorktreeChangeAtATime(root))

        const args = ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`]

        return yield* git(root, ...args).pipe(
          Effect.mapError(
            () =>
              new GitError({
                args,
                message: `${root} has no branch or commit ${base}; name a branch of a remote with the remote, such as origin/${base}`,
              }),
          ),
        )
      }),
      hasCommit: Effect.fn("Git.hasCommit")((dir, commit) =>
        SHA.test(commit)
          ? git(dir, "cat-file", "-e", `${commit}^{commit}`).pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            )
          : Effect.succeed(false),
      ),
      removeWorktree: Effect.fn("Git.removeWorktree")((root, worktree) =>
        git(root, "worktree", "remove", worktree).pipe(Effect.asVoid, oneWorktreeChangeAtATime(root)),
      ),
      archiveWorktree: Effect.fn("Git.archiveWorktree")((root, worktree, sessionId) =>
        Effect.gen(function* () {
          const dirty = yield* git(
            worktree,
            "status",
            "--porcelain",
            "--untracked-files=normal",
            "--ignore-submodules=none",
          )

          const ref = dirty || !(yield* containingBranch(worktree)) ? `refs/vibest/${sessionId}` : undefined

          if (ref) {
            const commit = yield* snapshot(worktree, sessionId)
            yield* git(worktree, ...noHooks, "update-ref", "--no-deref", ref, commit)
          }

          const cutoff = (yield* Clock.currentTimeMillis) - Duration.toMillis(Duration.days(ARCHIVE_DAYS))
          const refs = yield* git(root, "for-each-ref", "--format=%(committerdate:unix) %(refname)", "refs/vibest/")

          for (const line of refs.split("\n")) {
            const [date, name] = line.split(" ")

            if (name && Number(date) * 1000 < cutoff)
              yield* git(root, ...noHooks, "update-ref", "--no-deref", "-d", name)
          }

          yield* git(root, ...noHooks, "worktree", "remove", ...(dirty ? ["--force"] : []), worktree)

          return ref
        }).pipe(oneWorktreeChangeAtATime(root)),
      ),
      linkedWorktrees: Effect.fn("Git.linkedWorktrees")((root) =>
        git(root, "worktree", "list", "--porcelain").pipe(
          oneWorktreeChangeAtATime(root),
          Effect.map((out) =>
            out
              .split("\n")
              .filter((line) => line.startsWith("worktree "))
              .slice(1)
              .map((line) => line.slice("worktree ".length)),
          ),
        ),
      ),
      includedFiles: Effect.fn("Git.includedFiles")(function* (root) {
        const include = path.join(root, ".worktreeinclude")

        if (!(yield* fs.exists(include))) return []

        const named = nul(
          yield* gitRaw(root, ["ls-files", "-z", "--others", "--ignored", `--exclude-from=${include}`]),
        ).filter((f) => !f.endsWith("/"))

        return yield* ignored(root, named)
      }),
      ignored,
      state: Effect.fn("Git.state")(function* (worktree) {
        if ((yield* gitDirectory(worktree)) === undefined) return undefined

        const lines = (
          (yield* tryGit(worktree, "status", "--porcelain=v2", "--branch", "--untracked-files=normal")) ?? ""
        ).split("\n")

        const header = (key: string) =>
          lines.find((line) => line.startsWith(`# branch.${key} `))?.slice(`# branch.${key} `.length)

        const head = header("head")
        const branch = head === undefined || head === "(detached)" ? "" : head
        const dirty = lines.some((line) => line !== "" && !line.startsWith("#"))

        const contained =
          dirty || !!branch || !!(yield* containingBranch(worktree).pipe(Effect.orElseSucceed(() => undefined)))

        const pushed = header("ab")?.startsWith("+0 ") === true
        const why = dirty ? "uncommitted changes" : !contained ? "commits not on any branch" : ""

        return { branch, pushed, saved: !why, why } satisfies GitState
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.childProcessSpawner, PlatformNode.fileSystem, PlatformNode.path],
})
