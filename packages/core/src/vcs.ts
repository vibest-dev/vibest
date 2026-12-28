import { Host } from "@vibest/plugin/host"
import { InvalidRequest } from "@vibest/schema/error"
import { NotInRepository } from "@vibest/schema/session"
import type { Vcs as VcsSchema } from "@vibest/schema/vcs"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path, Semaphore, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { PlatformNode } from "./effect/platform.ts"
import { GitError } from "./worktree/git.ts"

export * as Vcs from "./vcs.ts"

export type Info = Omit<VcsSchema.Info, "location">

export interface Interface {
  readonly info: (directory: string) => Effect.Effect<Info, NotInRepository>
  readonly base: (directory: string) => Effect.Effect<VcsSchema.Base | null, NotInRepository>
  readonly status: (directory: string) => Effect.Effect<ReadonlyArray<VcsSchema.FileStatus>, NotInRepository>
  readonly diff: (
    directory: string,
    mode: VcsSchema.Mode,
    options: VcsSchema.DiffOptions,
  ) => Effect.Effect<ReadonlyArray<VcsSchema.FileDiff>, NotInRepository | InvalidRequest>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Vcs") {}

const GIT_CONCURRENCY = 4
const CONFIG = ["--no-optional-locks", "-c", "core.quotepath=false"]
const CREATED_FROM = "branch: Created from "
const DEFAULT_CONTEXT = 3
const DIFFERS = [0, 1]

const INTENT_TO_ADD = [
  "--literal-pathspecs",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.splitIndex=false",
  "add",
  "--intent-to-add",
  "--force",
  "--sparse",
  "--pathspec-from-file=-",
  "--pathspec-file-nul",
]

interface Item {
  readonly file: string
  readonly code: string
}

interface Counts {
  readonly additions: number
  readonly deletions: number
}

const nul = (text: string) => text.split("\0").filter(Boolean)

export const statusOf = (code: string): VcsSchema.ChangeStatus => {
  if (code === "??" || (code.includes("A") && !code.includes("D"))) return "added"

  if (code.includes("D") && !code.includes("A") && !code.includes("U")) return "deleted"

  return "modified"
}

const count = (value: string | undefined) => (value === undefined || value === "-" ? 0 : Number(value) || 0)

export const numstat = (text: string): ReadonlyMap<string, Counts> =>
  new Map(
    nul(text).flatMap((entry) => {
      const [additions, deletions, file] = entry.split("\t")

      return file === undefined ? [] : [[file, { additions: count(additions), deletions: count(deletions) }] as const]
    }),
  )

export const countPatch = (patch: string): Counts => {
  const hunks = patch.indexOf("\n@@")
  const lines = hunks === -1 ? [] : patch.slice(hunks).split("\n")

  return {
    additions: lines.filter((line) => line.startsWith("+")).length,
    deletions: lines.filter((line) => line.startsWith("-")).length,
  }
}

const GIT_HEADER = "diff --git a/"

export const patchesByFile = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text
      .split(/^(?=diff --git )/m)
      .filter((chunk) => chunk.startsWith(GIT_HEADER))
      .map((chunk) => {
        const names = chunk.slice(GIT_HEADER.length, chunk.indexOf("\n"))

        return [names.slice(0, (names.length - " b/".length) / 2), chunk] as const
      }),
  )

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const places = yield* Semaphore.make(GIT_CONCURRENCY)

    const git = (
      cwd: string,
      args: ReadonlyArray<string>,
      ok: ReadonlyArray<number> = [0],
      { index, input }: { readonly index?: string; readonly input?: string } = {},
    ) =>
      Host.capture("git", [...CONFIG, ...args], {
        cwd,
        ...(index !== undefined && { env: { GIT_INDEX_FILE: index }, extendEnv: true }),
        ...(input !== undefined && { stdin: Stream.make(new TextEncoder().encode(input)) }),
      }).pipe(
        places.withPermit,
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.catchTag("PlatformError", (e) => Effect.fail(new GitError({ args, message: e.message }))),
        Effect.flatMap((run) =>
          run !== undefined && ok.includes(run.exitCode)
            ? Effect.succeed(run.stdout)
            : Effect.fail(new GitError({ args, message: run?.stderr.trim() || "git failed" })),
        ),
      )

    const tryGit = (cwd: string, args: ReadonlyArray<string>) =>
      git(cwd, args).pipe(
        Effect.map((out) => out.trim() || undefined),
        Effect.orElseSucceed(() => undefined),
      )

    const mustGit = (cwd: string, args: ReadonlyArray<string>, ok?: ReadonlyArray<number>) =>
      git(cwd, args, ok).pipe(Effect.orDie)

    const repository = (directory: string) =>
      git(directory, ["rev-parse", "--show-prefix"]).pipe(
        Effect.flatMap((prefix) => (prefix.trim() === "" ? Effect.void : Effect.fail(prefix))),
        Effect.mapError(() => new NotInRepository({ path: directory })),
      )

    const hasHead = (directory: string) =>
      Effect.map(tryGit(directory, ["rev-parse", "--verify", "--quiet", "HEAD"]), (head) => head !== undefined)

    const currentBranch = (directory: string) => tryGit(directory, ["symbolic-ref", "--quiet", "--short", "HEAD"])

    const defaultBranch = Effect.fn("Vcs.defaultBranch")(function* (directory: string) {
      const remote = yield* tryGit(directory, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])

      if (remote !== undefined) return { name: remote.replace("refs/remotes/origin/", ""), ref: remote }
      const heads = (yield* tryGit(directory, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]))?.split("\n")
      const name = ["main", "master"].find((candidate) => heads?.includes(candidate))

      return name === undefined ? undefined : { name, ref: `refs/heads/${name}` }
    })

    const createdFrom = Effect.fn("Vcs.createdFrom")(function* (directory: string, current: string) {
      const history =
        (yield* tryGit(directory, ["reflog", "show", "--format=%gs", `refs/heads/${current}`]))?.split("\n") ?? []

      if (history.some((message) => message.startsWith("Branch: renamed "))) return undefined
      const origin = history.find((message) => message.startsWith(CREATED_FROM))?.slice(CREATED_FROM.length)

      if (origin === undefined || origin === "HEAD" || /[~^:@{}\s]/.test(origin)) return undefined

      const ref = yield* tryGit(directory, [
        "rev-parse",
        "--symbolic-full-name",
        "--verify",
        "--end-of-options",
        origin,
      ])

      if (ref === undefined || !/^refs\/(heads|remotes)\/.+/.test(ref) || ref.endsWith("/HEAD")) return undefined
      const name = ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/[^/]+\//, "")

      return name === current ? undefined : { name, ref }
    })

    const statusItems = (directory: string, untracked: "all" | "normal") =>
      Effect.map(
        mustGit(directory, ["status", "--porcelain=v1", `--untracked-files=${untracked}`, "--no-renames", "-z"]),
        (out) => nul(out).map((entry): Item => ({ code: entry.slice(0, 2), file: entry.slice(3) })),
      )

    const untrackedTogether = Effect.fn("Vcs.untrackedTogether")(
      function* (directory: string, files: ReadonlyArray<string>, args: ReadonlyArray<string>) {
        const listed = files.filter((file) => !file.endsWith("/"))

        if (listed.length < 2) return ""
        const index = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "vibest-vcs-" }), "index")
        yield* git(directory, INTENT_TO_ADD, [0], { index, input: listed.join("\0") })

        return yield* git(directory, ["diff", "--no-ext-diff", "--no-renames", ...args], [0], { index })
      },
      Effect.scoped,
      Effect.orElseSucceed(() => ""),
    )

    const untrackedPatch = (directory: string, file: string, context: number) =>
      file.endsWith("/")
        ? Effect.succeed("")
        : mustGit(directory, ["diff", "--no-index", `--unified=${context}`, "--", "/dev/null", file], DIFFERS)

    const byFile = <A extends { readonly file: string }>(rows: ReadonlyArray<A>) =>
      rows.toSorted((a, b) => a.file.localeCompare(b.file))

    return Service.of({
      info: Effect.fn("Vcs.info")(function* (directory) {
        yield* repository(directory)
        const current = yield* currentBranch(directory)
        const root = yield* defaultBranch(directory)

        return {
          provider: "git" as const,
          branch: { ...(current !== undefined && { current }), ...(root !== undefined && { default: root.name }) },
        }
      }),
      base: Effect.fn("Vcs.base")(function* (directory) {
        yield* repository(directory)
        const current = yield* currentBranch(directory)

        if (!(yield* hasHead(directory)) || current === undefined) return null
        const created = yield* createdFrom(directory, current)

        if (created !== undefined) return { ...created, source: "reflog" as const }
        const root = yield* defaultBranch(directory)

        return root?.name === current ? { ...root, source: "default" as const } : null
      }),
      status: Effect.fn("Vcs.status")(function* (directory) {
        yield* repository(directory)
        const items = yield* statusItems(directory, "all")

        const counts = (yield* hasHead(directory))
          ? numstat(yield* mustGit(directory, ["diff", "--no-ext-diff", "--no-renames", "--numstat", "-z", "HEAD"]))
          : new Map<string, Counts>()

        const untracked = items.filter((item) => item.code === "??").map((item) => item.file)
        const added = numstat(yield* untrackedTogether(directory, untracked, ["--numstat", "-z"]))

        const rows = yield* Effect.forEach(items, (item) =>
          Effect.gen(function* () {
            const counted =
              counts.get(item.file) ??
              added.get(item.file) ??
              (item.code === "??" ? countPatch(yield* untrackedPatch(directory, item.file, 0)) : undefined)

            return { file: item.file, additions: 0, deletions: 0, ...counted, status: statusOf(item.code) }
          }),
        )

        return byFile(rows)
      }),
      diff: Effect.fn("Vcs.diff")(function* (directory, mode, options) {
        yield* repository(directory)
        const context = options.context ?? DEFAULT_CONTEXT
        const head = yield* hasHead(directory)

        if (mode !== "working" && !head) return []
        const target = mode === "committed" ? ["HEAD"] : []

        const from =
          mode === "working"
            ? head
              ? "HEAD"
              : undefined
            : yield* Effect.gen(function* () {
                const base = options.base ?? (yield* defaultBranch(directory))?.ref

                if (base === undefined)
                  return yield* new InvalidRequest({
                    field: "base",
                    message: "this repository has no default branch to compare against; give base",
                  })
                const mergeBase = yield* tryGit(directory, ["merge-base", base, "HEAD"])

                if (mergeBase === undefined)
                  return yield* new InvalidRequest({ field: "base", message: `no merge base of ${base} and HEAD` })

                return mergeBase
              })

        const range = from === undefined ? [] : [from, ...target]
        const diffArgs = ["diff", "--no-ext-diff", "--no-renames"]

        const tracked =
          from === undefined
            ? []
            : nul(yield* mustGit(directory, [...diffArgs, "--name-status", "-z", ...range])).flatMap(
                (entry, index, all) =>
                  index % 2 === 0 && all[index + 1] !== undefined ? [{ code: entry, file: all[index + 1]! }] : [],
              )

        const counts =
          from === undefined
            ? new Map<string, Counts>()
            : numstat(yield* mustGit(directory, [...diffArgs, "--numstat", "-z", ...range]))

        const patches =
          tracked.length === 0
            ? new Map<string, string>()
            : patchesByFile(yield* mustGit(directory, [...diffArgs, `--unified=${context}`, ...range]))

        const untracked =
          mode === "committed"
            ? []
            : (yield* statusItems(directory, options.untracked === "folders" ? "normal" : "all")).filter(
                (item) => item.code === "??" && !tracked.some((change) => change.file === item.file),
              )

        const names = untracked.map((item) => item.file)
        const together = patchesByFile(yield* untrackedTogether(directory, names, [`--unified=${context}`]))

        const patchOf = (file: string) => {
          const patch = together.get(file)

          return patch === undefined ? untrackedPatch(directory, file, context) : Effect.succeed(patch)
        }

        const added = yield* Effect.forEach(untracked, (item) =>
          Effect.map(patchOf(item.file), (patch) => ({
            file: item.file,
            patch,
            ...countPatch(patch),
            status: "added" as const,
            ...(item.file.endsWith("/") && { more: true as const }),
          })),
        )

        const changed = tracked.map((item) => ({
          file: item.file,
          patch: patches.get(item.file) ?? "",
          ...(counts.get(item.file) ?? { additions: 0, deletions: 0 }),
          status: statusOf(item.code),
        }))

        return byFile([...changed, ...added])
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.childProcessSpawner, PlatformNode.fileSystem, PlatformNode.path],
})
