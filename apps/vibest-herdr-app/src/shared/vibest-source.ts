import net from "net"

import type { LaunchPayload, LaunchSuccess, SendBody } from "@vibest/protocol/payloads"
import type { StoredEvent } from "@vibest/protocol/schemas"
import type { Attention } from "@vibest/schema/attention"
import type { Issue } from "@vibest/schema/issue"
import type { ProjectInfoResult } from "@vibest/schema/project"
import type { HarnessInfo } from "@vibest/schema/session"
import type { AsyncContext } from "gpui-kit"
import { appHome, exec, home, readTextFile, setShared, shared } from "herdr"

import { REMOTE_READER } from "./remote-reader.ts"
import { SseResponse } from "./sse.ts"
import { addTurnReply, type TurnReply, turnReplyOf } from "./turn-replies.ts"
import { LOCAL, type VibestState } from "./vibest-model.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { LEASE_MS, leaseStep, parseLease, type WatchLease } from "./watch-lease.ts"
import { applyFrame, emptyState } from "./watch-state.ts"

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

interface SeenParams {
  readonly finished: number
}

interface ReplyAttentionParams {
  readonly message: string
  readonly directory: string
}

interface ResolveAttentionParams {
  readonly id: string
  readonly directory: string
}

interface ArchiveProjectParams {
  readonly project: string
  readonly force?: boolean
}

type CallBody =
  | LaunchPayload
  | SeenParams
  | ReplyAttentionParams
  | ResolveAttentionParams
  | ArchiveProjectParams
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

const call = async <T>(method: string, path: string, body?: CallBody, machine = LOCAL): Promise<T | null> => {
  if (machine !== LOCAL) return there<T>(machine, method, path, body ? JSON.stringify(body) : "")

  const d = await daemon()

  if (!d) throw new Error("vibestd is not running")

  const init: ShellFetchOptions = body
    ? { method, headers: { ...auth(d), "content-type": "application/json" }, body: JSON.stringify(body) }
    : { method, headers: auth(d) }

  const response = await fetch(`${d.url}${path}`, init)
  const text = await response.text()
  const reply: (T & { _tag?: string; message?: string }) | null = text === "" ? null : JSON.parse(text)

  if (!response.ok) {
    throw new VibestdError(reply?._tag ?? "", reply?.message ?? `vibestd answered ${response.status}`)
  }

  return reply
}

export const launch = async (params: LaunchPayload, machine: string): Promise<string | null> =>
  (await call<typeof LaunchSuccess.Type>("POST", "/api/session/launch", params, machine))?.sessionId ?? null

export const sendMessage = async (id: string, message: string, machine: string): Promise<void> => {
  await call<object>("POST", `/api/session/${encodeURIComponent(id)}/send`, { message }, machine)
}

export const markSeen = async (id: string, finished: number): Promise<void> => {
  await call<object>("POST", `/api/session/${id}/seen`, { finished })
}

export interface HarnessChoice {
  readonly harness: string
  readonly problem: string | null
}

export const harnesses = async (machine: string): Promise<HarnessChoice[]> =>
  ((await call<{ readonly data: readonly HarnessInfo[] }>("GET", "/api/harness", undefined, machine))?.data ?? []).map(
    (info) => ({ harness: info.id, problem: info.status.type === "available" ? null : info.status.message }),
  )

export const archiveProject = async (projectId: string, machine: string, force = false): Promise<void> => {
  const body: ArchiveProjectParams = force ? { project: projectId, force: true } : { project: projectId }

  await call<object>("POST", "/api/project/archive", body, machine)
}

export const NOT_CONNECTED = "Not connected to vibest"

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

interface AddedProject {
  readonly projectId: string
}

export const addProject = async (directory: string): Promise<string | null> =>
  (await cli<AddedProject>(["project", "add"], directory, LOCAL))?.projectId ?? null

export const replyAttention = async (directory: string, ref: string, message: string): Promise<void> => {
  await call<VibestAttention>("POST", `/api/attention/${encodeURIComponent(ref)}/reply`, { message, directory })
}

export const resolveAttention = async (directory: string, id: string): Promise<void> => {
  await call<VibestAttention[]>("POST", "/api/attention/resolve", { id, directory })
}

export interface ProjectSnapshot {
  readonly issues: VibestIssue[]
  readonly attention: VibestAttention[]
  readonly info: VibestProjectInfo | null
  readonly notes: string | null
}

export const projectSnapshot = async (directory: string): Promise<ProjectSnapshot> => {
  const at = `?directory=${encodeURIComponent(directory)}`

  const [issues, attention, info] = await Promise.all([
    call<VibestIssue[]>("GET", `/api/issue${at}`),
    call<VibestAttention[]>("GET", `/api/attention${at}`),
    call<VibestProjectInfo>("GET", `/api/project/info${at}`),
  ])

  const notes = info === null ? null : await readTextFile(info.notes)

  return { issues: issues ?? [], attention: attention ?? [], info, notes }
}

const STATE = "vibest.state"

const LEASE = SIGNAL.watchLease

const CONNECTING = "Connecting…"

const sharedState = (raw: string): VibestState => (raw === "" ? emptyState(CONNECTING) : JSON.parse(raw))

export class SharedVibestState {
  raw = ""
  value: VibestState = emptyState(CONNECTING)

  get state(): VibestState {
    const raw = String(shared(STATE) ?? "")

    if (raw !== this.raw) {
      this.raw = raw
      this.value = sharedState(raw)
    }

    return this.value
  }

  get lease(): WatchLease | null {
    return parseLease(String(shared(LEASE) ?? ""))
  }
}

export class VibestFeed {
  state: VibestState = { ...sharedState(String(shared(STATE) ?? "")), note: CONNECTING }
  run = 0

  start(cx: AsyncContext): void {
    this.run += 1
    this.state = { ...sharedState(String(shared(STATE) ?? "")), note: CONNECTING }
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

  set(cx: AsyncContext, state: VibestState, run: number): void {
    if (run !== this.run) return

    this.state = state
    setShared(STATE, JSON.stringify(state))
    cx.notify()
  }

  async watch(cx: AsyncContext, run: number): Promise<void> {
    const d = await daemon()

    if (!d) return this.set(cx, { ...this.state, note: NOT_CONNECTED }, run)

    const socket = await net.connect("127.0.0.1", d.port)
    const sse = new SseResponse()
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r\n`)

    await socket.write(`GET /api/watch HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`)

    try {
      for (;;) {
        const bytes = await socket.read()

        if (run !== this.run) return

        if (bytes === null) {
          if (sse.status !== 200) throw new Error(sse.refusal())

          return this.set(cx, { ...this.state, note: "Reconnecting to vibest…" }, run)
        }

        const frames = sse.push(bytes)

        if (frames.length > 0) {
          this.set(
            cx,
            frames.reduce((state, frame) => applyFrame(state, frame, Date.now()), this.state),
            run,
          )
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
  feed = new VibestFeed()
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
  replies: readonly TurnReply[] = []
  following: string | null = null

  follow(sessionId: string | null, cx: AsyncContext): void {
    if (sessionId === this.following) return

    this.following = sessionId
    this.replies = []

    if (sessionId !== null) this.start(sessionId, cx)
  }

  start(sessionId: string, cx: AsyncContext): void {
    cx.spawn(async (task) => {
      await this.read(sessionId, task).catch((): undefined => undefined)

      if (this.following === sessionId) task.timer.after(RETRY_MS, (again) => this.start(sessionId, again))
    })
  }

  async read(sessionId: string, cx: AsyncContext): Promise<void> {
    const d = await daemon()

    if (!d) return

    const socket = await net.connect("127.0.0.1", d.port)
    const sse = new SseResponse()
    const headers = Object.entries({ ...auth(d), "vibest-caller": "cli" }).map(([k, v]) => `${k}: ${v}\r\n`)
    const path = `/api/event?session=${encodeURIComponent(sessionId)}&follow=true`

    await socket.write(`GET ${path} HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`)

    try {
      for (;;) {
        const bytes = await socket.read()

        if (bytes === null || this.following !== sessionId) return

        const found = sse.messages(bytes).flatMap((body): TurnReply[] => {
          const event: StoredEvent = JSON.parse(body)
          const reply = turnReplyOf(event)

          return reply === null ? [] : [reply]
        })

        if (found.length > 0) {
          this.replies = found.reduce(addTurnReply, this.replies)
          cx.notify()
        }
      }
    } finally {
      socket.close()
    }
  }
}
