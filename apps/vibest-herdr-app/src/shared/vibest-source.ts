import net from "net"

import type { AsyncContext } from "gpui-kit"
import { appHome, exec, home, readTextFile, setShared, shared } from "herdr"

import { REMOTE_READER } from "./remote-reader.ts"
import { SseResponse } from "./sse.ts"
import { LOCAL, type VibestState } from "./vibest-model.ts"
import { applyFrame, emptyState, type MachineView, machineView, type WatchEvent, withMachines } from "./watch-state.ts"

const RETRY_MS = 3000

interface Daemon {
  readonly url: string
  readonly port: number
  readonly token: string
  readonly protocol: number
}

interface FeedConfig {
  readonly home?: string
}

const vibestHome = async (): Promise<string> => {
  const text = await readTextFile(`${appHome()}/vibest.json`)
  const config: FeedConfig = text === null ? {} : JSON.parse(text)

  return config.home ?? `${home()}/.vibest`
}

const daemon = async (): Promise<Daemon | null> => {
  const text = await readTextFile(`${await vibestHome()}/vibestd.pid`)

  return text === null || text.trim() === "" ? null : (JSON.parse(text).http ?? null)
}

const auth = (d: Daemon) => ({
  "vibest-token": d.token,
  "vibest-protocol": String(d.protocol),
})

interface LaunchParams {
  readonly projectId: string
  readonly harness: string
  readonly runtime: string
  readonly focus: boolean
  readonly fresh: boolean
}

interface Launched {
  readonly sessionId: string
}

interface SeenParams {
  readonly finished: number
}

interface ReplyAttentionParams {
  readonly message: string
}

interface ResolveAttentionParams {
  readonly id: string
}

interface ArchiveProjectParams {
  readonly project: string
  readonly force?: boolean
}

interface UnarchiveProjectParams {
  readonly project: string
}

type CallBody =
  | LaunchParams
  | SeenParams
  | ReplyAttentionParams
  | ResolveAttentionParams
  | ArchiveProjectParams
  | UnarchiveProjectParams

export type VibestTaskStatus = "backlog" | "todo" | "in_progress" | "in_review" | "blocked" | "done" | "canceled"

export interface VibestTask {
  readonly id: string
  readonly projectId: string
  readonly number: number
  readonly title: string
  readonly status: VibestTaskStatus
  readonly sessions: readonly string[]
  readonly artifacts: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
}

export interface VibestAttention {
  readonly id: string
  readonly projectId: string
  readonly sessionId: string | null
  readonly taskId: string | null
  readonly summary: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly resolvedAt: number | null
}

export interface VibestProjectInfo {
  readonly directory: string
  readonly preferences: string
  readonly notes: string
  readonly memories: string
  readonly artifacts: string
}

interface RawProjectInfo {
  readonly directory: string
  readonly preferences: string
  readonly notes?: string
  readonly docs?: string
  readonly memories: string
  readonly artifacts: string
}

export class DaemonStatusError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export const isUnsupportedRouteError = (err: Error): boolean =>
  err instanceof DaemonStatusError && (err.status === 403 || err.status === 404)

const REMOTE_MS = 60_000

interface RemoteReply<T> {
  readonly status: number
  readonly body: (T & { message?: string }) | null
}

const there = async <T>(
  machine: string,
  method: string,
  path: string,
  body: string,
  repository?: string,
): Promise<T | null> => {
  const args = ["-c", REMOTE_READER, method, path, body, ...(repository ? [repository] : [])]
  const ran = await exec("python3", args, { on: machine, timeout: REMOTE_MS })

  if (ran.code !== 0) throw new Error(ran.stderr.trim().split("\n").at(-1) || `cannot reach vibest on ${machine}`)

  const reply: RemoteReply<T> = JSON.parse(ran.stdout)

  if (reply.status < 200 || reply.status >= 300) {
    throw new DaemonStatusError(reply.status, reply.body?.message ?? `vibestd on ${machine} answered ${reply.status}`)
  }

  return reply.body
}

const call = async <T>(
  method: string,
  path: string,
  body?: CallBody,
  machine = LOCAL,
  repository?: string,
): Promise<T | null> => {
  if (machine !== LOCAL) return there<T>(machine, method, path, body ? JSON.stringify(body) : "", repository)

  const d = await daemon()

  if (!d) throw new Error("vibestd is not running")

  const baseHeaders = repository ? { ...auth(d), "vibest-caller": "cli", "vibest-repository": repository } : auth(d)

  const init: ShellFetchOptions = body
    ? { method, headers: { ...baseHeaders, "content-type": "application/json" }, body: JSON.stringify(body) }
    : { method, headers: baseHeaders }

  const response = await fetch(`${d.url}${path}`, init)
  const text = await response.text()
  const reply: (T & { message?: string }) | null = text === "" ? null : JSON.parse(text)

  if (!response.ok) {
    throw new DaemonStatusError(response.status, reply?.message ?? `vibestd answered ${response.status}`)
  }

  return reply
}

export const launch = async (params: LaunchParams, machine: string): Promise<string | null> =>
  (await call<Launched>("POST", "/api/session/launch", params, machine))?.sessionId ?? null

export const markSeen = async (id: string, finished: number): Promise<void> => {
  await call<object>("POST", `/api/session/${id}/seen`, { finished })
}

export interface HarnessChoice {
  readonly harness: string
  readonly problem: string | null
}

export const harnesses = async (machine: string): Promise<HarnessChoice[]> =>
  (await call<HarnessChoice[]>("GET", "/api/harness", undefined, machine)) ?? []

export interface DaemonArchivedProject {
  readonly id: string
  readonly directory: string
  readonly archivedAt: number
}

interface RawListedProject {
  readonly id: string
  readonly directory: string
  readonly archivedAt?: number | null
}

export const archiveProject = async (projectId: string, machine: string, force = false): Promise<void> => {
  const body: ArchiveProjectParams = force ? { project: projectId, force: true } : { project: projectId }

  await call<object>("POST", "/api/project/archive", body, machine)
}

export const unarchiveProject = async (projectId: string, machine: string): Promise<void> => {
  await call<object>("POST", "/api/project/unarchive", { project: projectId }, machine)
}

export const listArchivedProjects = async (machine: string): Promise<readonly DaemonArchivedProject[]> => {
  const rows = (await call<readonly RawListedProject[]>("GET", "/api/project/list?all=true", undefined, machine)) ?? []

  return rows.flatMap((row) =>
    row.archivedAt !== null && row.archivedAt !== undefined
      ? [{ id: row.id, directory: row.directory, archivedAt: row.archivedAt }]
      : [],
  )
}

const VIBEST = 'PATH="$HOME/.bun/bin:$HOME/.local/bin:$PATH" exec vibest "$@"'

const cli = async <T>(args: string[], directory: string, machine: string): Promise<T | null> => {
  const ran = await exec("sh", ["-c", VIBEST, "vibest", ...args], {
    cwd: directory,
    on: machine === LOCAL ? null : machine,
    timeout: REMOTE_MS,
  })

  if (ran.code !== 0) throw new Error(ran.stderr.trim().split("\n").at(-1) || `vibest ${args.join(" ")} failed`)

  const text = ran.stdout.trim()

  return text === "" ? null : JSON.parse(text)
}

export const replyAttention = async (
  directory: string,
  ref: string,
  message: string,
  machine: string,
): Promise<VibestAttention | null> =>
  call<VibestAttention>("POST", `/api/attention/${encodeURIComponent(ref)}/reply`, { message }, machine, directory)

export const resolveAttention = async (directory: string, id: string, machine: string): Promise<void> => {
  await cli<object>(["attention", "resolve", id], directory, machine)
}

const SNAPSHOT = String.raw`export PATH="$HOME/.bun/bin:$HOME/.local/bin:$PATH"
part() { if out=$("$@" 2>&1); then printf '%s' "$out"; else printf 'ERR %s' "$(printf '%s' "$out" | tail -n 1)"; fi; printf '\036'; }
part vibest task list
part vibest attention list
info=$(vibest project get 2>/dev/null)
case "$info" in "{"*) ;; *) info=$(vibest project info 2>/dev/null) ;; esac
printf '%s\036' "$info"
notes=$(printf '%s' "$info" | sed -n 's/.*"notes":"\([^"]*\)".*/\1/p')
if [ -n "$notes" ] && [ -f "$notes" ]; then cat "$notes"; else printf '\035'; fi`

export interface ProjectSnapshot {
  readonly tasks: VibestTask[]
  readonly attention: VibestAttention[]
  readonly info: VibestProjectInfo | null
  readonly notes: string | null
  readonly error: string
}

const projectInfoOf = (raw: RawProjectInfo): VibestProjectInfo => ({
  directory: raw.directory,
  preferences: raw.preferences,
  notes: raw.notes ?? `${raw.directory}/notes.md`,
  memories: raw.memories,
  artifacts: raw.artifacts,
})

export const projectSnapshot = async (directory: string, machine: string): Promise<ProjectSnapshot> => {
  const ran = await exec("sh", ["-c", SNAPSHOT], {
    cwd: directory,
    on: machine === LOCAL ? null : machine,
    timeout: REMOTE_MS,
  })

  const [tasks = "", attention = "", info = "", notes = "\u001d"] = ran.stdout.split("\u001e")
  const old = `vibest on ${machine} does not know this command; run vibest update there`

  const problem = (part: string): string =>
    part.startsWith("ERR ") ? part.slice(4) : /^\s*[[{]/.test(part) || part.trim() === "" ? "" : old

  const listed = <T>(part: string): T[] => (problem(part) === "" && part.trim() !== "" ? JSON.parse(part) : [])

  const failed = problem(tasks) || problem(attention) || problem(info)

  return {
    tasks: listed<VibestTask>(tasks),
    attention: listed<VibestAttention>(attention),
    info: problem(info) === "" && info.trim() !== "" ? projectInfoOf(JSON.parse(info)) : null,
    notes: notes === "\u001d" ? null : notes,
    error: failed || (ran.code === 0 ? "" : ran.stderr.trim().split("\n").at(-1) || "vibest failed"),
  }
}

const MACHINES = "vibest.machines"

type MachineViews = Readonly<Record<string, MachineView>>

const noViews: MachineViews = {}
const read = { raw: "", views: noViews }

export const machineViews = (): MachineViews => {
  const raw = String(shared(MACHINES) ?? localStorage.getItem(MACHINES) ?? "")

  if (raw !== read.raw) {
    read.raw = raw
    read.views = raw === "" ? {} : JSON.parse(raw)
  }

  return read.views
}

export const everywhere = (local: VibestState): VibestState => withMachines(local, machineViews())

export const readMachine = async (name: string): Promise<MachineView> => {
  try {
    const event = await there<WatchEvent>(name, "GET", "/api/watch", "")

    return event ? machineView(event, name) : { projects: [], sessions: [], reason: "vibestd sent nothing" }
  } catch (error) {
    return { projects: [], sessions: [], reason: error instanceof Error ? error.message : String(error) }
  }
}

export const publishMachines = (views: MachineViews): void => {
  const raw = JSON.stringify(views)

  if (raw === String(shared(MACHINES) ?? "")) return

  setShared(MACHINES, raw)
  localStorage.setItem(MACHINES, raw)
}

export const keepKnown = (known: MachineView | undefined, read: MachineView): MachineView =>
  read.reason !== "" && known ? { ...known, reason: read.reason } : read

const LAST = "vibest.last-state"

const SAVE_MS = 60_000
const saved = { at: 0 }

const lastState = (): VibestState => {
  const raw = localStorage.getItem(LAST) ?? ""

  if (raw === "") return emptyState("Connecting…")

  const known: VibestState = JSON.parse(raw)

  return { ...known, note: "Connecting…" }
}

const rememberState = (state: VibestState): void => {
  const now = Date.now()

  if (now - saved.at < SAVE_MS) return

  saved.at = now
  localStorage.setItem(LAST, JSON.stringify(state))
}

export class VibestFeed {
  state: VibestState = lastState()
  loaded = false

  start(cx: AsyncContext): void {
    cx.spawn(async (task) => {
      await this.watch(task).catch((error: Error) =>
        this.set(task, { ...this.state, note: `vibestd: ${error.message}` }),
      )
      task.timer.after(RETRY_MS, (again) => this.start(again))
    })
  }

  set(cx: AsyncContext, state: VibestState): void {
    this.state = state

    if (this.loaded && state.note === "") rememberState(state)

    cx.notify()
  }

  async watch(cx: AsyncContext): Promise<void> {
    const d = await daemon()

    if (!d) return this.set(cx, { ...this.state, note: "vibestd is not running" })

    const socket = await net.connect("127.0.0.1", d.port)
    const sse = new SseResponse()
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r\n`)

    await socket.write(`GET /api/watch HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`)

    try {
      for (;;) {
        const bytes = await socket.read()

        if (bytes === null) {
          if (sse.status !== 200) throw new Error(sse.refusal())

          return this.set(cx, { ...this.state, note: "vibestd ended the watch, reconnecting…" })
        }

        const frames = sse.push(bytes)

        if (frames.length > 0) {
          if (frames.some((frame) => frame.result?.some((event) => "projects" in event))) this.loaded = true

          this.set(cx, frames.reduce(applyFrame, this.state))
        }

        if (frames.some((frame) => frame.error)) return
      }
    } finally {
      socket.close()
    }
  }
}
