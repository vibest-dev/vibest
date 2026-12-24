import { Host } from "@vibest/plugin/host"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, Layer, Match, Predicate } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { PlatformNode } from "../effect/platform.ts"

export * as Processes from "./processes.ts"

export type Liveness = "exited" | "alive" | "unknown"

export const livenessOf = (probe: () => void): Liveness => {
  try {
    probe()

    return "alive"
  } catch (e) {
    const code = Predicate.hasProperty(e, "code") ? e.code : undefined

    return Match.value(code).pipe(
      Match.when("ESRCH", (): Liveness => "exited"),
      Match.when("EPERM", (): Liveness => "alive"),
      Match.orElse((): Liveness => "unknown"),
    )
  }
}

export type GroupSignal = "SIGTERM" | "SIGKILL"

export const validPid = <A>(pid: A): pid is A & number => Predicate.isNumber(pid) && Number.isInteger(pid) && pid > 0

export class ProcessPlatform extends Context.Service<
  ProcessPlatform,
  {
    readonly liveness: (pid: number) => Liveness
    readonly terminate: (pid: number) => void
    readonly signalGroup: (pid: number, signal: GroupSignal) => void
    readonly pid: number
    readonly uid: number | undefined
  }
>()("@vibest/ProcessPlatform") {}

export const processPlatformNode = LayerNode.unbound(ProcessPlatform)

export const LSOF_TIMEOUT = Duration.seconds(10)
export const LSOF_KILL_AFTER = Duration.seconds(1)
export const PS_TIMEOUT = Duration.seconds(2)

export const lsofArgs = (uid: number) => ["+w", "-a", "-u", String(uid), "-d", "cwd", "-FpRcfn0"]

const PS_ARGS = ["-x", "-o", "pid=,ppid=,comm="]

export type ProcessRun = Host.Captured

export interface Interface {
  readonly liveness: (pid: number) => Effect.Effect<Liveness>
  readonly terminate: (pid: number) => Effect.Effect<"sent" | "denied">
  readonly signalGroup: (pid: number, signal: GroupSignal) => Effect.Effect<void>
  readonly cwdUsers: (dirs: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<number> | undefined>
  readonly tree: (root: number) => Effect.Effect<SessionTree | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Processes") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const platform = yield* ProcessPlatform
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    const lsof = (uid: number) =>
      runFor("lsof", lsofArgs(uid), LSOF_TIMEOUT).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      )

    const ps = runFor("ps", PS_ARGS, PS_TIMEOUT).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    )

    return Service.of({
      liveness: Effect.fn("Processes.liveness")((pid) =>
        Effect.sync(() => (validPid(pid) ? platform.liveness(pid) : "unknown")),
      ),
      terminate: Effect.fn("Processes.terminate")((pid) =>
        Effect.sync(() => {
          if (!validPid(pid) || pid === platform.pid) return "denied" as const

          try {
            platform.terminate(pid)

            return "sent" as const
          } catch (e) {
            return Predicate.hasProperty(e, "code") && e.code === "ESRCH" ? ("sent" as const) : ("denied" as const)
          }
        }),
      ),
      signalGroup: Effect.fn("Processes.signalGroup")((pid, signal) =>
        Effect.sync(() => {
          if (!validPid(pid) || pid === platform.pid) return

          try {
            platform.signalGroup(pid, signal)
          } catch {
            return
          }
        }),
      ),
      cwdUsers: Effect.fn("Processes.cwdUsers")((dirs) =>
        platform.uid === undefined || !Number.isInteger(platform.uid) || platform.uid < 0
          ? Effect.succeed(undefined)
          : lsof(platform.uid).pipe(
              Effect.map((run) => cwdHolders(run, platform.pid, dirs, (pid) => platform.liveness(pid) === "exited")),
            ),
      ),
      tree: Effect.fn("Processes.tree")((root) =>
        validPid(root)
          ? ps.pipe(
              Effect.map((run) =>
                run === undefined || run.exitCode !== 0 ? undefined : sessionTree(root, parseProcessTable(run.stdout)),
              ),
            )
          : Effect.succeed(undefined),
      ),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [processPlatformNode, PlatformNode.childProcessSpawner],
})

export const runFor = Effect.fn("Processes.runFor")(
  (command: string, args: ReadonlyArray<string>, timeout: Duration.Input) =>
    Host.capture(command, args, { timeout, forceKillAfter: LSOF_KILL_AFTER }).pipe(
      Effect.orElseSucceed(() => undefined),
    ),
)

export type ProcessRow = { readonly pid: number; readonly ppid: number; readonly command: string }

const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "nu"])

const commandName = (command: string) => command.replace(/^-/, "").replace(/^.*\//, "")

export const parseProcessTable = (stdout: string): ReadonlyArray<ProcessRow> => {
  const rows: Array<ProcessRow> = []

  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S.*)$/.exec(line)

    if (!match) continue
    const pid = Number(match[1])
    const ppid = Number(match[2])
    const command = match[3]

    if (!validPid(pid) || !Number.isInteger(ppid) || ppid < 0 || command === undefined) continue
    rows.push({ pid, ppid, command: command.trim() })
  }

  return rows
}

export interface SessionTree {
  readonly harness: ReadonlyArray<number>
  readonly shell: number | undefined
}

export const sessionTree = (root: number, rows: ReadonlyArray<ProcessRow>): SessionTree => {
  const byPid = new Map(rows.map((row) => [row.pid, row]))
  const children = new Map<number, Array<number>>()

  for (const row of rows) {
    const list = children.get(row.ppid)

    if (list) list.push(row.pid)
    else children.set(row.ppid, [row.pid])
  }

  const seen = new Set<number>()
  const harness: Array<number> = []

  const walk = (pid: number) => {
    if (!validPid(pid) || seen.has(pid)) return
    seen.add(pid)
    harness.push(pid)

    for (const child of children.get(pid) ?? []) walk(child)
  }

  walk(root)
  const above = byPid.get(byPid.get(root)?.ppid ?? -1)

  const isShell = above !== undefined && above.pid > 1 && SHELLS.has(commandName(above.command)) && !seen.has(above.pid)

  return { harness, shell: isShell ? above.pid : undefined }
}

export const cwdHolders = (
  run: ProcessRun | undefined,
  self: number,
  dirs: ReadonlyArray<string>,
  exited: (pid: number) => boolean,
): ReadonlyArray<number> | undefined => {
  if (run === undefined || run.exitCode !== 0 || run.stderr.trim() !== "") return undefined
  const holders = new Set<number>()
  const unreadable: Array<Unreadable> = []
  let pid: number | undefined
  let parent: number | undefined
  let command: string | undefined
  let file: "cwd" | undefined
  let canary = false
  let unnamed = false

  for (const set of run.stdout.split("\n")) {
    if (set === "") continue
    const fields = set.split("\0")

    if (fields.pop() !== "") return undefined

    for (const field of fields) {
      const value = field.slice(1)

      if (field[0] === "p") {
        if (file !== undefined || unnamed) return undefined
        unnamed = true
        pid = Number(value)
        parent = undefined
        command = undefined

        if (!validPid(pid) || String(pid) !== value) return undefined
      } else if (field[0] === "R") {
        if (!unnamed || file !== undefined || parent !== undefined) return undefined
        parent = Number(value)

        if (!Number.isInteger(parent) || parent < 0 || String(parent) !== value) return undefined
      } else if (field[0] === "c") {
        if (!unnamed || file !== undefined || command !== undefined) return undefined
        command = value
      } else if (field[0] === "f") {
        if (pid === undefined || file !== undefined || value !== "cwd") return undefined
        file = "cwd"
      } else if (field[0] === "n") {
        if (pid === undefined || file === undefined) return undefined

        if (DIAGNOSTIC.test(value)) {
          if (pid === self) return undefined

          if (!exited(pid)) {
            if (!value.startsWith(`/proc/${pid}/cwd (readlink: `)) return undefined
            unreadable.push({ pid, parent, command: command ?? "" })
          }
        } else {
          if (pid === self) canary = true

          if (dirs.some((dir) => mayBeIn(value, dir))) holders.add(pid)
        }

        file = undefined
        unnamed = false
      } else return undefined
    }
  }

  if (file !== undefined || unnamed || !canary) return undefined

  if (!unreadable.every((p) => isUserManager(p, unreadable))) return undefined

  return [...holders]
}

type Unreadable = { readonly pid: number; readonly parent: number | undefined; readonly command: string }

const SYSTEMD_USER_MANAGER = "systemd"
const SYSTEMD_PAM_HELPER = "(sd-pam)"

const isUserManager = (p: Unreadable, unreadable: ReadonlyArray<Unreadable>): boolean =>
  (p.command === SYSTEMD_USER_MANAGER && p.parent === 1) ||
  (p.command === SYSTEMD_PAM_HELPER &&
    unreadable.some((m) => m.pid === p.parent && m.command === SYSTEMD_USER_MANAGER && m.parent === 1))

const DIAGNOSTIC = / \((readlink|stat): /

const mayBeIn = (name: string, dir: string) => {
  const base = dir.replace(/\/+$/, "")
  const deleted = name.replace(/ \(deleted\)$/, "")
  const escape = deleted.search(/[\\^]/)

  if (escape >= 0) {
    const known = deleted.slice(0, escape)
    const target = `${base}/`

    return target.startsWith(known) || known.startsWith(target)
  }

  return deleted === base || deleted.startsWith(`${base}/`)
}
