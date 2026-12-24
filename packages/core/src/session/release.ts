import { ArchiveOutcome } from "@vibest/schema/archive"
import { RuntimeUnreachable } from "@vibest/schema/session"
import { canonicalTarget } from "@vibest/schema/terminal"
import { Clock, Duration, Effect, FileSystem, Option, Path } from "effect"

import { awaitOn, Bus } from "../bus.ts"
import { type SessionRow, runtimeOf, exitedAt } from "../database/rows.ts"
import { listProjectRepositories, workspaceGit } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
import { Processes, validPid } from "../runtime/processes.ts"
import { agentState, formatTerminal, type Runtime, type Terminal } from "../runtime/registry.ts"
import { gitState, mainCheckout, removeWorktree } from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { WorktreeLocation } from "../worktree/location.ts"
import type { Launcher } from "./launcher.ts"
import { SessionStore } from "./store.ts"
import { removeLaunchFiles } from "./system-prompt.ts"

type ProcessState = ArchiveOutcome["processes"]

export const CWD_WAIT = Duration.seconds(10)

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

    if (pid === undefined || !validPid(pid))
      return unsupported("it was started by an older vibest, which recorded no process to stop")
    const detached = Effect.map(input.detach, (ok) => ({ result: ok ? ("stopped" as const) : ("moved" as const) }))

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

export const make = Effect.fnUntraced(function* (endTerminal: Launcher.Interface["endTerminal"]) {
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

          const kept = (reason: string) => {
            reasons.push(reason)

            return Effect.succeed("kept" as const)
          }

          const outcome = yield* endTerminal(h, id, input.terminal).pipe(
            Effect.catchTags({
              SessionBusy: (error) => kept(error.message),
              RuntimeError: (error) => {
                if (error.code === "not_found") return Effect.succeed("closed" as const)

                if (error.code === "unreachable")
                  return Effect.fail(
                    new RuntimeUnreachable({
                      sessionId: runtimeOf(session),
                      message: `closing terminal ${label}: ${error.message}`,
                    }),
                  )

                return kept(`closing terminal ${label} failed; its processes are not confirmed gone`)
              },
            }),
          )

          if (outcome === "left") reasons.push(`terminal ${label} stays open: a person started the session in it`)

          return outcome
        })

      const confirmExited = Effect.gen(function* () {
        const asked = yield* processes.cwdUsers([real, worktree]).pipe(Effect.timeoutOption(CWD_WAIT))
        const users = Option.getOrUndefined(asked)

        if (users === undefined)
          return {
            state: "unknown" as const,
            why: Option.isNone(asked)
              ? `vibest could not finish listing this user's processes working in it within ${Duration.format(CWD_WAIT)}`
              : "vibest could not get a complete list of this user's processes working in it (lsof missing, failed, warned or timed out)",
          }

        if (users.length > 0)
          return { state: "alive" as const, why: `process ${users.join(", ")} has its working directory in it` }

        return { state: "exited" as const, why: "" }
      })

      const harnessPid = session.process?.pid

      const running = validPid(harnessPid) ? yield* processes.tree(harnessPid) : undefined

      const pane = yield* closeTerminal()

      const owned =
        pane === "left" || running?.shell === undefined ? running?.harness : [...running.harness, running.shell]

      const survivors: Array<number> = []

      if (pane !== "kept" && owned !== undefined) {
        const deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(TREE_EXIT_WAIT)

        for (;;) {
          survivors.length = 0

          for (const pid of owned) if ((yield* processes.liveness(pid)) !== "exited") survivors.push(pid)

          if (survivors.length === 0 || (yield* Clock.currentTimeMillis) >= deadline) break
          yield* Effect.sleep(TREE_EXIT_POLL)
        }
      }

      const projectDirectory = yield* projectStore.projectDirectory(session.projectId)
      const roots = yield* location.roots(projectDirectory)
      const managedWorktree = yield* location.managed(worktree, projectDirectory)

      const confirmed =
        pane === "kept"
          ? { state: "unknown" as const, why: "its processes are not confirmed gone" }
          : !managedWorktree
            ? { state: "exited" as const, why: "" }
            : owned === undefined
              ? yield* confirmExited
              : survivors.length > 0
                ? { state: "alive" as const, why: `process ${survivors.join(", ")} of ${id} still runs` }
                : { state: "exited" as const, why: "" }

      const ownState = (): ProcessState => {
        if (exitedAt(session) !== null) return "exited"

        if (owned === undefined) return confirmed.state

        return survivors.length > 0 ? "alive" : "exited"
      }

      const processState: ProcessState = pane === "kept" ? "unknown" : ownState()

      if (survivors.length > 0)
        reasons.push(
          `process ${survivors.join(", ")} of ${id} still runs after its ${pane === "left" ? "harness exited" : "terminal closed"}`,
        )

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

        if (!managedWorktree) return `${worktree} is not under ${roots.join(" or ")}; left alone`

        const sharing = (live: ReadonlyArray<string>) =>
          live.length > 0 ? `worktree kept: session ${live.join(", ")} still works in it` : undefined

        const othersLive = sessionStore.othersLiveInDirectory(id)
        const early = sharing(yield* othersLive)

        if (early) {
          keptForAnother = true

          return early
        }

        const removeLinked = (repoRoot: string, path: string) =>
          Effect.gen(function* () {
            const state = yield* gitState(path)

            if (!state?.saved) return { stop: false, reason: `worktree kept: ${state?.why ?? "git cannot read it"}` }
            const again = sharing(yield* othersLive)

            if (again) {
              keptForAnother = true

              return { stop: true, reason: again }
            }

            const refused = yield* removeWorktree(repoRoot, path).pipe(
              Effect.as(undefined),
              Effect.catchTag("GitError", (e) => Effect.succeed(e.message)),
            )

            return refused === undefined ? undefined : { stop: false, reason: `worktree kept: git refused: ${refused}` }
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

            const kept = yield* removeLinked(repoRoot, child.path)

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
        pane: pane === "left" ? ("kept" as const) : pane,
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
