import { ArchiveOutcome } from "@vibest/schema/archive"
import { RuntimeUnreachable } from "@vibest/schema/session"
import { canonicalTarget } from "@vibest/schema/terminal"
import { Duration, Effect, FileSystem, Option, Path } from "effect"

import { awaitOn, Bus } from "../bus.ts"
import { type SessionRow, runtimeOf, exitedAt } from "../database/rows.ts"
import { listProjectRepositories, workspaceGit } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
import { Processes, validPid } from "../runtime/processes.ts"
import { agentState, formatTerminal, type Runtime, type Terminal } from "../runtime/registry.ts"
import { gitState, mainCheckout } from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { WorktreeLocation } from "../worktree/location.ts"
import { SessionStore } from "./store.ts"
import { removeLaunchFiles } from "./system-prompt.ts"

type ProcessState = ArchiveOutcome["processes"]

export const HARNESS_EXIT_WAIT = Duration.seconds(10)

export const TREE_EXIT_WAIT = Duration.seconds(10)

const TREE_EXIT_POLL = Duration.millis(100)

export const stopAgent = (
  h: Runtime,
  terminal: Terminal,
  input: {
    readonly pid: number | undefined
    readonly detach: Effect.Effect<boolean>
    readonly reattach: Effect.Effect<void>
  },
) =>
  Effect.gen(function* () {
    const processes = yield* Processes.Service
    const pid = input.pid
    const unsupported = (reason: string) => ({ result: "unsupported" as const, reason })

    const detached = Effect.map(input.detach, (ok) => ({ result: ok ? ("stopped" as const) : ("moved" as const) }))

    if (pid === undefined || !validPid(pid))
      return yield* Effect.uninterruptible(
        Effect.gen(function* () {
          if ((yield* detached).result === "moved") return { result: "moved" as const }

          const failed = yield* h.close(terminal).pipe(
            Effect.as(undefined),
            Effect.catchTag("RuntimeError", (error) => Effect.succeed(error.code === "not_found" ? undefined : error)),
          )

          if (failed === undefined) return { result: "stopped" as const }
          yield* input.reattach

          return unsupported(`closing its terminal failed: ${failed.message}`)
        }),
      )

    const liveness = yield* processes.liveness(pid)

    if (liveness === "exited") return yield* detached
    const seen = yield* agentState(h, terminal).pipe(Effect.orElseSucceed(() => "unknown" as const))

    if ((seen === "absent" || seen === "unknown") && liveness !== "alive")
      return unsupported(
        "vibest cannot tell whether its harness still runs there, so its process may be another program now",
      )

    return yield* Effect.uninterruptible(
      Effect.scoped(
        Effect.gen(function* () {
          if ((yield* detached).result === "moved") return { result: "moved" as const }
          const gone = processes.liveness(pid).pipe(Effect.map((l) => l === "exited"))
          const subscription = yield* (yield* Bus.Service).subscribe()

          const exited =
            (yield* processes.terminate(pid)) === "sent" &&
            (yield* awaitOn(
              subscription,
              gone.pipe(Effect.map((yes) => (yes ? Option.some(true) : Option.none()))),
              (event) =>
                Effect.succeed(
                  event.type === "terminal.exited" && canonicalTarget(event.data.terminal) === canonicalTarget(terminal)
                    ? Option.some(true)
                    : Option.none(),
                ),
              HARNESS_EXIT_WAIT,
              gone,
            ))

          if (exited) return { result: "stopped" as const }
          yield* input.reattach

          return { result: "running" as const }
        }),
      ),
    )
  })

export interface ReleaseInput {
  readonly h: Runtime | undefined
  readonly session: SessionRow
  readonly terminal: Terminal | undefined
  readonly keepWorktree: boolean | undefined
  readonly reasons: ReadonlyArray<string>
}

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const processes = yield* Processes.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* Git.Service
  const projectStore = yield* ProjectStore.Service
  const location = yield* WorktreeLocation.Service

  const release = (input: ReleaseInput) =>
    Effect.gen(function* () {
      const { h, session } = input
      const id = session.id
      const reasons = [...input.reasons]
      const directory = yield* sessionStore.sessionDirectory(id)

      if (!directory) {
        reasons.push(`${id} records no directory; nothing was deleted`)

        return {
          sessionId: id,
          processes: "unknown" as const,
          pane: "none" as const,
          workspace: "none" as const,
          worktree: "kept" as const,
          path: "",
          branches: [],
          reasons,
        }
      }

      const worktree = directory
      const exists = worktree !== "" && (yield* fs.exists(worktree))
      const real = exists ? yield* fs.realPath(worktree) : worktree

      const closeTerminal = () =>
        Effect.gen(function* () {
          if (h === undefined || input.terminal === undefined) return "none" as const
          const label = formatTerminal(h, input.terminal)

          const outcome = yield* h.close(input.terminal).pipe(
            Effect.as("closed" as const),
            Effect.catchTag("RuntimeError", (error) =>
              error.code === "unreachable"
                ? Effect.fail(
                    new RuntimeUnreachable({
                      sessionId: runtimeOf(session),
                      message: `closing terminal ${label}: ${error.message}`,
                    }),
                  )
                : Effect.succeed(error.code === "not_found" ? ("closed" as const) : ("kept" as const)),
            ),
          )

          if (outcome === "kept") {
            reasons.push(`closing terminal ${label} failed; its processes are not confirmed gone`)

            return "kept" as const
          }

          return "closed" as const
        })

      const harnessPid = session.process?.pid
      const owned = validPid(harnessPid) ? yield* processes.tree(harnessPid) : undefined
      const pane = yield* closeTerminal()
      const projectDirectory = yield* projectStore.projectDirectory(session.projectId)
      const roots = yield* location.roots(projectDirectory)
      const managedWorktree = yield* location.managed(worktree, projectDirectory)

      const confirmed = yield* Effect.gen(function* () {
        if (pane === "kept")
          return { state: "unknown" as const, why: "its terminal was not closed, so nothing is proven" }

        if (owned === undefined && !managedWorktree) return { state: "exited" as const, why: "" }

        const check =
          owned === undefined
            ? processes.cwdUsers([real, worktree])
            : Effect.filter(owned, (pid) => processes.liveness(pid).pipe(Effect.map((state) => state !== "exited")))

        let survivors: ReadonlyArray<number> | undefined

        const wait = Effect.gen(function* () {
          for (;;) {
            const users = yield* check

            if (users === undefined || users.length === 0) return users
            survivors = users
            yield* Effect.sleep(TREE_EXIT_POLL)
          }
        })

        const asked = yield* wait.pipe(Effect.timeoutOption(TREE_EXIT_WAIT))
        const users = Option.getOrElse(asked, () => survivors)

        if (users === undefined)
          return {
            state: "unknown" as const,
            why: Option.isNone(asked)
              ? `vibest could not finish listing this user's processes working in it within ${Duration.format(TREE_EXIT_WAIT)}`
              : "vibest could not get a complete list of this user's processes working in it (lsof missing, failed, warned or timed out)",
          }

        if (users.length === 0) return { state: "exited" as const, why: "" }

        if (owned === undefined)
          return { state: "alive" as const, why: `process ${users.join(", ")} has its working directory in it` }

        const why = `process ${users.join(", ")} of ${id} still runs`
        reasons.push(`${why} after its terminal closed`)

        return { state: "alive" as const, why }
      })

      const processState: ProcessState = pane !== "kept" && exitedAt(session) !== null ? "exited" : confirmed.state

      if (pane !== "kept" && exitedAt(session) === null) {
        yield* sessionStore.endProcess(id, "archived")
      }

      let keptForAnother = false
      const g = exists ? yield* gitState(worktree) : undefined
      const multiGit = exists ? yield* workspaceGit(worktree).pipe(Effect.orDie) : undefined

      const root = exists
        ? yield* mainCheckout(worktree).pipe(Effect.option, Effect.map(Option.getOrUndefined))
        : undefined

      const linked = (repoRoot: string, path: string) =>
        Effect.gen(function* () {
          const at = yield* fs.realPath(path).pipe(Effect.orElseSucceed(() => path))

          return (yield* Git.Service.use((git) => git.linkedWorktrees(repoRoot))).includes(at)
        })

      const keepWorktree = Effect.gen(function* () {
        if (input.keepWorktree) return "worktree kept as asked (--keep-worktree)"

        if (worktree === projectDirectory) return `${worktree} is the project's own directory; nothing to remove`

        if (!managedWorktree) return `${worktree} is not under ${roots.join(" or ")}; left alone`

        const sharing = (live: ReadonlyArray<string>) =>
          live.length > 0 ? `worktree kept: session ${live.join(", ")} still works in it` : undefined

        const othersLive = sessionStore.othersLiveInDirectory(id)
        const early = sharing(yield* othersLive)

        if (early) {
          keptForAnother = true

          return early
        }

        const removeLinked = (repoRoot: string, path: string, prefix = "") =>
          Effect.gen(function* () {
            const again = sharing(yield* othersLive)

            if (again) {
              keptForAnother = true

              return { stop: true, reason: again }
            }

            return yield* git.archiveWorktree(repoRoot, path, id).pipe(
              Effect.map((ref) => {
                if (ref) reasons.push(`${prefix}unsaved files are in ${ref}, kept for ${Git.ARCHIVE_DAYS} days`)

                return undefined
              }),
              Effect.catchTag("GitError", (e) =>
                Effect.succeed({ stop: false, reason: `worktree kept: git refused: ${e.message}` }),
              ),
            )
          })

        const isLinked = root !== undefined && (yield* linked(root, worktree))
        const children = isLinked ? undefined : yield* listProjectRepositories(worktree).pipe(Effect.orDie)

        if (!isLinked && !children) return `${worktree} is not a worktree of its repository; left alone`

        if (confirmed.state !== "exited") return `worktree kept: ${confirmed.why}`

        if (children) {
          const notes: string[] = []

          for (const child of children) {
            const repoRoot = yield* mainCheckout(child.path).pipe(Effect.option, Effect.map(Option.getOrUndefined))

            if (repoRoot === undefined || !(yield* linked(repoRoot, child.path))) {
              notes.push(`${child.name}: ${child.path} is not a worktree of its repository; left alone`)
              continue
            }

            const kept = yield* removeLinked(repoRoot, child.path, `${child.name}: `)

            if (kept === undefined) continue

            if (kept.stop) return [kept.reason, ...notes].join("; ")
            notes.push(`${child.name}: ${kept.reason}`)
          }

          if (notes.length > 0) return notes.join("; ")
          const left = yield* fs.readDirectory(worktree).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))

          if (left.length === 0) yield* fs.remove(worktree, { recursive: true }).pipe(Effect.ignore)

          return undefined
        }

        if (root === undefined) return `${worktree} is not a worktree of its repository; left alone`

        return (yield* removeLinked(root, worktree))?.reason
      }).pipe(
        Effect.catchTag("GitError", (e) => Effect.succeed(`worktree kept: git cannot list worktrees: ${e.message}`)),
      )

      let tree: "removed" | "kept" | "gone" = "gone"

      if (!exists) reasons.push(`${worktree} was already gone`)
      else {
        const kept = yield* keepWorktree
        tree = kept === undefined ? "removed" : "kept"

        if (kept !== undefined) reasons.push(kept)
      }

      if ((tree !== "kept" || keptForAnother || !managedWorktree) && processState === "exited") {
        yield* removeLaunchFiles(id)
      }

      const branches = multiGit
        ? multiGit.flatMap((r) => (r.branch ? [{ repository: r.name, branch: r.branch }] : []))
        : g?.branch
          ? [{ repository: path.basename(root ?? worktree), branch: g.branch }]
          : []

      return {
        sessionId: id,
        processes: processState,
        pane,
        workspace: "none" as const,
        worktree: tree,
        path: worktree,
        branches,
        reasons,
      }
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
    )

  return { release }
})
