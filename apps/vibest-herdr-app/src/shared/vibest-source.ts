import net from "net"

import type { AsyncContext } from "gpui-kit"
import { appHome, exec, home, readTextFile, setShared, shared } from "herdr"

import { REMOTE_READER } from "./remote-reader.ts"
import { SseResponse } from "./sse.ts"
import { LOCAL, type VibestState } from "./vibest-model.ts"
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

type CallBody = LaunchParams | SeenParams | ReplyAttentionParams | ResolveAttentionParams | ArchiveProjectParams

export type VibestIssueStatus = "backlog" | "todo" | "in_progress" | "in_review" | "blocked" | "done" | "canceled"

export interface VibestIssue {
  readonly id: string
  readonly projectId: string
  readonly number: number
  readonly title: string
  readonly status: VibestIssueStatus
  readonly sessions: readonly string[]
  readonly artifacts: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
}

export interface VibestAttention {
  readonly id: string
  readonly projectId: string
  readonly sessionId: string | null
  readonly issueId: string | null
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

export const archiveProject = async (projectId: string, machine: string, force = false): Promise<void> => {
  const body: ArchiveProjectParams = force ? { project: projectId, force: true } : { project: projectId }

  await call<object>("POST", "/api/project/archive", body, machine)
}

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
}

export class VibestFeed {
  state: VibestState = { ...sharedState(String(shared(STATE) ?? "")), note: CONNECTING }

  start(cx: AsyncContext): void {
    this.set(cx, this.state)
    this.follow(cx)
  }

  follow(cx: AsyncContext): void {
    cx.spawn(async (task) => {
      await this.watch(task).catch((error: Error) =>
        this.set(task, { ...this.state, note: `vibestd: ${error.message}` }),
      )
      task.timer.after(RETRY_MS, (again) => this.follow(again))
    })
  }

  set(cx: AsyncContext, state: VibestState): void {
    this.state = state
    setShared(STATE, JSON.stringify(state))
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
          this.set(
            cx,
            frames.reduce((state, frame) => applyFrame(state, frame, Date.now()), this.state),
          )
        }

        if (frames.some((frame) => frame.error)) return
      }
    } finally {
      socket.close()
    }
  }
}
