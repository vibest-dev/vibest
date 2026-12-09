import net from "net"

import type { LaunchPayload, LaunchSuccess, SendBody } from "@vibest/protocol/payloads"
import type { StoredEvent } from "@vibest/protocol/schemas"
import type { Attention } from "@vibest/schema/attention"
import type { Issue } from "@vibest/schema/issue"
import type { ProjectInfoResult } from "@vibest/schema/project"
import type { HarnessInfo } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import type { AsyncContext } from "gpui-kit"
import { appHome, exec, home, readTextFile, setShared, shared } from "herdr"

import {
  HARNESS_RETRY_MS,
  harnessesListed,
  harnessListFailed,
  harnessListRetried,
  listingHarnesses,
  unlistedMachines,
} from "./harness-list.ts"
import { REMOTE_READER } from "./remote-reader.ts"
import { SseResponse } from "./sse.ts"
import { FollowedReplies, repliesPath, type ReplyRun, type TurnReply } from "./turn-replies.ts"
import {
  type HarnessList,
  LOCAL,
  NOT_CONNECTED,
  refusalNote,
  type VibestState,
  type WatchedState,
} from "./vibest-model.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { LEASE_MS, leaseStep, parseLease, type WatchLease } from "./watch-lease.ts"
import {
  applyFrame,
  firstDelivery,
  harnessListsOf,
  NOTHING_PUBLISHED,
  published,
  RECONNECTING,
  viewOf,
} from "./watch-state.ts"

const RETRY_MS = 3000

interface Server {
  readonly url: string
  readonly port: number
  readonly token: string
}

interface FeedConfig {
  readonly home?: string
}

const vibestHome = async (): Promise<string> => {
  const text = await readTextFile(`${appHome()}/vibest.json`)
  const config: FeedConfig = text === null ? {} : JSON.parse(text)

  return config.home ?? `${home()}/.vibest`
}

const server = async (): Promise<Server | null> => {
  const text = await readTextFile(`${await vibestHome()}/vibestd.pid`)

  return text === null || text.trim() === "" ? null : (JSON.parse(text).http ?? null)
}

const auth = (d: Server) => ({
  "vibest-token": d.token,
  "vibest-protocol": String(PROTOCOL),
})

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

interface OpenProjectParams {
  readonly directory: string
}

interface AddMachineParams {
  readonly name: string
  readonly target: string
}

interface OpenedProject {
  readonly projectId: string
}

type CallBody =
  | LaunchPayload
  | SeenParams
  | ReplyAttentionParams
  | ResolveAttentionParams
  | ArchiveProjectParams
  | OpenProjectParams
  | AddMachineParams
  | SendBody

export type VibestIssueStatus = Issue.Status

export type VibestIssue = Issue.Info

export type VibestAttention = Attention.Info

export type VibestProjectInfo = typeof ProjectInfoResult.Type

export class VibestdError extends Error {
  constructor(
    readonly tag: string,
    message: string,
  ) {
    super(message)
  }
}

const REMOTE_MS = 60_000

interface RemoteReply<T> {
  readonly status: number
  readonly body: (T & { _tag?: string; message?: string }) | null
}

const there = async <T>(machine: string, method: string, path: string, body: string): Promise<T | null> => {
  const ran = await exec("python3", ["-c", REMOTE_READER, method, path, body], { on: machine, timeout: REMOTE_MS })

  if (ran.code !== 0) throw new Error(ran.stderr.trim().split("\n").at(-1) || `cannot reach vibest on ${machine}`)

  const reply: RemoteReply<T> = JSON.parse(ran.stdout)

  if (reply.status < 200 || reply.status >= 300) {
    throw new VibestdError(
      reply.body?._tag ?? "",
      reply.body?.message ?? `vibestd on ${machine} answered ${reply.status}`,
    )
  }

  return reply.body
}

interface Page<T> {
  readonly data: readonly T[]
  readonly cursor: { readonly next?: string }
}

const call = async <T>(
  method: string,
  path: string,
  body?: CallBody,
  machine = LOCAL,
  project?: string,
): Promise<T | null> => {
  if (machine !== LOCAL) return there<T>(machine, method, path, body ? JSON.stringify(body) : "")

  const d = await server()

  if (!d) throw new Error("vibestd is not running")

  const headers = { ...auth(d), ...(project !== undefined && { "vibest-project-id": project }) }

  const init: ShellFetchOptions = body
    ? { method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }
    : { method, headers }

  const response = await fetch(`${d.url}${path}`, init)
  const text = await response.text()
  const reply: (T & { _tag?: string; message?: string }) | null = text === "" ? null : JSON.parse(text)

  if (!response.ok) {
    throw new VibestdError(reply?._tag ?? "", reply?.message ?? `vibestd answered ${response.status}`)
  }

  return reply
}

export const launch = async (projectId: string, params: LaunchPayload, machine: string): Promise<string | null> => {
  const payload: LaunchPayload = machine === LOCAL ? params : { ...params, machine }

  return (
    (await call<typeof LaunchSuccess.Type>("POST", "/api/session/launch", payload, LOCAL, projectId))?.sessionId ?? null
  )
}

export const sendMessage = async (id: string, message: string, machine: string): Promise<void> => {
  await call<object>("POST", `/api/session/${encodeURIComponent(id)}/send`, { message }, machine)
}

export const markSeen = async (id: string, finished: number): Promise<void> => {
  await call<object>("POST", `/api/session/${id}/seen`, { finished })
}

const harnessInfos = async (machine: string): Promise<readonly HarnessInfo[]> => {
  const path = machine === LOCAL ? "/api/harness" : `/api/harness?machine=${encodeURIComponent(machine)}`

  return (await call<{ readonly data: readonly HarnessInfo[] }>("GET", path))?.data ?? []
}

export const archiveProject = async (projectId: string, machine: string, force = false): Promise<void> => {
  const body: ArchiveProjectParams = force ? { project: projectId, force: true } : { project: projectId }

  await call<object>("POST", "/api/project/archive", body, machine)
}

export const addProject = async (directory: string): Promise<string | null> =>
  (await call<OpenedProject>("POST", "/api/project/open", { directory }))?.projectId ?? null

export const addMachine = async (name: string, target: string): Promise<void> => {
  await call<object>("POST", "/api/machine", { name, target })
}

export const replyAttention = async (projectId: string, ref: string, message: string): Promise<void> => {
  await call<VibestAttention>("POST", `/api/attention/${encodeURIComponent(ref)}/reply`, { message }, LOCAL, projectId)
}

export const resolveAttention = async (projectId: string, id: string): Promise<void> => {
  await call<VibestAttention[]>("POST", "/api/attention/resolve", { id }, LOCAL, projectId)
}

export interface ProjectSnapshot {
  readonly issues: VibestIssue[]
  readonly attention: VibestAttention[]
  readonly info: VibestProjectInfo | null
  readonly notes: string | null
}

const everyPage = async <T>(path: string, projectId: string, after?: string): Promise<T[]> => {
  const query = after === undefined ? "?limit=500" : `?limit=500&cursor=${encodeURIComponent(after)}`
  const page = await call<Page<T>>("GET", `${path}${query}`, undefined, LOCAL, projectId)
  const rest = page?.cursor.next === undefined ? [] : await everyPage<T>(path, projectId, page.cursor.next)

  return [...(page?.data ?? []), ...rest]
}

export const projectSnapshot = async (projectId: string): Promise<ProjectSnapshot> => {
  const [issues, attention, info] = await Promise.all([
    everyPage<VibestIssue>("/api/issue", projectId),
    everyPage<VibestAttention>("/api/attention", projectId),
    call<VibestProjectInfo>("GET", "/api/project/info", undefined, LOCAL, projectId),
  ])

  const notes = info === null ? null : await readTextFile(info.notes)

  return { issues, attention, info, notes }
}

const STATE = "vibest.state"

const LEASE = SIGNAL.watchLease

const CONNECTING = "Connecting…"

const HARNESSES = "vibest.harnesses"

const sharedWatched = (): WatchedState => ({
  ...viewOf(String(shared(STATE) ?? ""), CONNECTING),
  harnesses: harnessListsOf(String(shared(HARNESSES) ?? "")),
  note: CONNECTING,
})

export class SharedVibestState {
  raw = ""
  value: VibestState = viewOf("", CONNECTING)
  listsRaw = ""
  lists: readonly HarnessList[] = []

  get state(): VibestState {
    const raw = String(shared(STATE) ?? "")

    if (raw !== this.raw) {
      this.raw = raw
      this.value = viewOf(raw, CONNECTING)
    }

    return this.value
  }

  get harnesses(): readonly HarnessList[] {
    const raw = String(shared(HARNESSES) ?? "")

    if (raw !== this.listsRaw) {
      this.listsRaw = raw
      this.lists = harnessListsOf(raw)
    }

    return this.lists
  }

  get lease(): WatchLease | null {
    return parseLease(String(shared(LEASE) ?? ""))
  }
}

export class VibestFeed {
  state: WatchedState = sharedWatched()
  written = NOTHING_PUBLISHED
  run = 0
  stream = 0

  constructor(readonly delivered: () => void) {}

  start(cx: AsyncContext): void {
    this.run += 1
    this.state = sharedWatched()
    this.written = NOTHING_PUBLISHED
    this.set(cx, this.state, this.run)
    this.follow(cx, this.run)
  }

  stop(): void {
    this.run += 1
  }

  follow(cx: AsyncContext, run: number): void {
    if (run !== this.run) return

    cx.spawn(async (task) => {
      await this.watch(task, run).catch(() => this.set(task, { ...this.state, note: NOT_CONNECTED }, run))
      task.timer.after(RETRY_MS, (again) => this.follow(again, run))
    })
  }

  set(cx: AsyncContext, state: WatchedState, run: number): void {
    if (run !== this.run) return

    const next = published(state)
    const first = firstDelivery(this.state, state)

    if (next.view !== this.written.view) setShared(STATE, next.view)

    if (next.harnesses !== this.written.harnesses) setShared(HARNESSES, next.harnesses)

    this.state = state
    this.written = next

    if (first) this.delivered()

    cx.notify()
  }

  listHarnesses(cx: AsyncContext, run: number): void {
    const machines = unlistedMachines(this.state)

    if (machines.length === 0) return

    this.set(cx, machines.reduce(listingHarnesses, this.state), run)

    const stream = this.stream

    for (const machine of machines) {
      cx.spawn(async (task) => {
        const infos = await harnessInfos(machine).catch((): null => null)

        if (infos !== null) return this.set(task, harnessesListed(this.state, machine, infos), run)

        this.set(task, harnessListFailed(this.state, machine), run)
        task.timer.after(HARNESS_RETRY_MS, (again) => this.retryHarnesses(again, run, stream, machine))
      })
    }
  }

  retryHarnesses(cx: AsyncContext, run: number, stream: number, machine: string): void {
    if (run !== this.run || stream !== this.stream) return

    this.set(cx, harnessListRetried(this.state, machine), run)
    this.listHarnesses(cx, run)
  }

  async watch(cx: AsyncContext, run: number): Promise<void> {
    const d = await server()

    if (!d) return this.set(cx, { ...this.state, note: NOT_CONNECTED }, run)

    const socket = await net.connect("127.0.0.1", d.port)
    const sse = new SseResponse()
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r\n`)

    this.stream += 1

    await socket.write(`GET /api/watch HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`)

    try {
      for (;;) {
        const bytes = await socket.read()

        if (run !== this.run) return

        if (bytes === null) {
          const note = sse.status === 200 ? RECONNECTING : refusalNote(sse.refusalTag())

          return this.set(cx, { ...this.state, note }, run)
        }

        const frames = sse.push(bytes)

        if (frames.length > 0) {
          this.set(
            cx,
            frames.reduce((state, frame) => applyFrame(state, frame, Date.now()), this.state),
            run,
          )
          this.listHarnesses(cx, run)
        }

        if (frames.some((frame) => frame.error)) return
      }
    } finally {
      socket.close()
    }
  }
}

export class WatchOwner {
  id = `${Date.now()}-${Math.random()}`
  feed = new VibestFeed(() => this.renew())
  seen = new SharedVibestState()
  owning = false

  get state(): VibestState {
    return this.owning ? this.feed.state : this.seen.state
  }

  start(cx: AsyncContext): void {
    this.step(cx)
    cx.timer.every(LEASE_MS, (tick) => this.step(tick))
  }

  release(): void {
    if (!this.owning) return

    this.owning = false
    this.feed.stop()
    setShared(LEASE, "")
  }

  renew(): void {
    if (this.owning) setShared(LEASE, JSON.stringify({ owner: this.id, at: Date.now() }))
  }

  step(cx: AsyncContext): void {
    const now = Date.now()
    const step = leaseStep(parseLease(String(shared(LEASE) ?? "")), this.id, this.owning, now)

    if (step === "yield") {
      this.owning = false
      this.feed.stop()
    }

    if (step === "take" || step === "keep") setShared(LEASE, JSON.stringify({ owner: this.id, at: now }))

    if (step === "take" && !this.owning) {
      this.owning = true
      this.feed.start(cx)
    }
  }
}

export class TurnReplies {
  followed = new FollowedReplies()

  get replies(): readonly TurnReply[] {
    return this.followed.replies
  }

  get failed(): boolean {
    return this.followed.failed
  }

  follow(sessionId: string | null, cx: AsyncContext): void {
    const run = this.followed.follow(sessionId)

    if (run !== null) this.start(run, cx)
  }

  start(run: ReplyRun, cx: AsyncContext): void {
    if (!this.followed.isLive(run)) return

    cx.spawn(async (task) => {
      const answered = await this.read(run, task).catch(() => false)

      if (!answered && this.followed.fail(run)) task.notify()

      task.timer.after(RETRY_MS, (again) => this.start(run, again))
    })
  }

  async read(run: ReplyRun, cx: AsyncContext): Promise<boolean> {
    const d = await server()

    if (!d) return false

    const socket = await net.connect("127.0.0.1", d.port)
    const sse = new SseResponse()
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r\n`)
    const path = repliesPath(run.sessionId, this.followed.seq)

    await socket.write(`GET ${path} HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`)

    try {
      for (;;) {
        const bytes = await socket.read()

        if (bytes === null || !this.followed.isLive(run)) return sse.status === 200

        const events = sse.messages(bytes).map((body): StoredEvent => JSON.parse(body))

        if (sse.status === 200 && this.followed.take(run, events)) cx.notify()
      }
    } finally {
      socket.close()
    }
  }
}
