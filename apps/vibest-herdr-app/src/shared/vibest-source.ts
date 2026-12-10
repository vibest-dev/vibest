import net from "net"

import type {
  AttentionReplyBody,
  LaunchPayload,
  LaunchSuccess,
  MachineAddBody,
  ProjectAddBody,
  ProjectArchiveBody,
  SeenBody,
  SendBody,
} from "@vibest/protocol/payloads"
import type { StoredEvent } from "@vibest/protocol/schemas"
import type { Attention } from "@vibest/schema/attention"
import { MACHINE_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import type { Issue } from "@vibest/schema/issue"
import type { ProjectInfoResult } from "@vibest/schema/project"
import { projectNotesPath } from "@vibest/schema/project-folder"
import type { HarnessInfo } from "@vibest/schema/session"
import type { AsyncContext } from "gpui-kit"
import { appHome, home, readTextFile, setShared, shared } from "herdr"

import { refusalFrom, VibestdError } from "./refusal.ts"
import { SseResponse } from "./sse.ts"
import { FollowedReplies, repliesPath, type ReplyRun, type TurnReply } from "./turn-replies.ts"
import { auth, CONNECTING, type FeedHost, HARNESSES, RETRY_MS, type Server, STATE, VibestFeed } from "./vibest-feed.ts"
import { type HarnessList, LOCAL, type VibestState } from "./vibest-model.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { LEASE_MS, leaseStep, parseLease, type WatchLease } from "./watch-lease.ts"
import { harnessListsOf, viewOf } from "./watch-state.ts"

interface FeedConfig {
  readonly home?: string
}

const vibestHome = async (): Promise<string> => {
  const text = await readTextFile(`${appHome()}/vibest.json`)
  const config: FeedConfig = text === null ? {} : JSON.parse(text)

  return config.home ?? `${home()}/.vibest`
}

const server = async (): Promise<Server | null> => {
  const home = await vibestHome()
  const text = (await readTextFile(`${home}/vibestd.json`)) ?? (await readTextFile(`${home}/vibestd.pid`))

  return text === null || text.trim() === "" ? null : (JSON.parse(text).http ?? null)
}

interface OpenedProject {
  readonly projectId: string
}

type CallBody =
  | typeof LaunchPayload.Encoded
  | typeof SendBody.Encoded
  | typeof SeenBody.Encoded
  | typeof ProjectArchiveBody.Encoded
  | typeof ProjectAddBody.Encoded
  | typeof MachineAddBody.Encoded
  | typeof AttentionReplyBody.Encoded
  | typeof Attention.ResolveInput.Encoded

export type VibestIssueStatus = Issue.Status

export type VibestIssue = Issue.Info

export type VibestAttention = Attention.Info

export type VibestProjectInfo = typeof ProjectInfoResult.Type

export { VibestdError }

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
  const d = await server()

  if (!d) throw new Error("vibestd is not running")

  const headers = {
    ...auth(d),
    ...(project !== undefined && { [PROJECT_HEADER]: project }),
    ...(machine !== LOCAL && { [MACHINE_HEADER]: machine }),
  }

  const init: ShellFetchOptions = body
    ? { method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }
    : { method, headers }

  const response = await fetch(`${d.url}${path}`, init)
  const text = await response.text()

  if (!response.ok)
    throw refusalFrom(response.status, text.startsWith("{") ? JSON.parse(text) : text === "" ? null : { message: text })

  const reply: T | null = text === "" ? null : JSON.parse(text)

  return reply
}

export const launch = async (projectId: string, params: LaunchPayload, machine: string): Promise<string | null> =>
  (await call<typeof LaunchSuccess.Type>("POST", "/api/session/launch", params, machine, projectId))?.sessionId ?? null

export const sendMessage = async (id: string, message: string): Promise<void> => {
  await call<object>("POST", `/api/session/${encodeURIComponent(id)}/send`, {
    message,
  } satisfies typeof SendBody.Encoded)
}

export const markSeen = async (id: string, finished: number): Promise<void> => {
  await call<object>("POST", `/api/session/${id}/seen`, { finishedTurns: finished } satisfies typeof SeenBody.Encoded)
}

const harnessInfos = async (machine: string): Promise<readonly HarnessInfo[]> => {
  return (await call<{ readonly data: readonly HarnessInfo[] }>("GET", "/api/harness", undefined, machine))?.data ?? []
}

export const archiveProject = async (projectId: string, machine: string, force = false): Promise<void> => {
  const body: typeof ProjectArchiveBody.Encoded = force ? { force: true } : {}

  await call<object>("POST", `/api/project/${encodeURIComponent(projectId)}/archive`, body, machine)
}

export const addProject = async (directory: string): Promise<string | null> =>
  (await call<OpenedProject>("POST", "/api/project/location", { directory } satisfies typeof ProjectAddBody.Encoded))
    ?.projectId ?? null

export const addMachine = async (name: string, target: string): Promise<void> => {
  await call<object>("POST", "/api/machine", { name, target } satisfies typeof MachineAddBody.Encoded)
}

export const replyAttention = async (projectId: string, ref: string, message: string): Promise<void> => {
  await call<VibestAttention>(
    "POST",
    `/api/attention/${encodeURIComponent(ref)}/reply`,
    { message } satisfies typeof AttentionReplyBody.Encoded,
    LOCAL,
    projectId,
  )
}

export const resolveAttention = async (projectId: string, id: string): Promise<void> => {
  await call<{ readonly data: VibestAttention[] }>(
    "POST",
    "/api/attention/resolve",
    { attentionId: id } satisfies typeof Attention.ResolveInput.Encoded,
    LOCAL,
    projectId,
  )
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

const notesText = (directory: string, machine: string) =>
  readTextFile(projectNotesPath(directory), { on: machine === LOCAL ? null : machine })

export const projectNotes = async (projectId: string, machine: string): Promise<string | null> => {
  const info = await call<VibestProjectInfo>("GET", "/api/project/current", undefined, machine, projectId)

  return info === null ? null : notesText(info.directory, machine)
}

export const projectSnapshot = async (projectId: string): Promise<ProjectSnapshot> => {
  const [issues, attention, info] = await Promise.all([
    everyPage<VibestIssue>("/api/issue", projectId),
    everyPage<VibestAttention>("/api/attention", projectId),
    call<VibestProjectInfo>("GET", "/api/project/current", undefined, LOCAL, projectId),
  ])

  const notes = info === null ? null : await notesText(info.directory, LOCAL)

  return { issues, attention, info, notes }
}

const LEASE = SIGNAL.watchLease

const host: FeedHost = {
  server,
  connect: (port) => net.connect("127.0.0.1", port),
  harnesses: harnessInfos,
  read: (key) => String(shared(key) ?? ""),
  write: setShared,
}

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

export class WatchOwner {
  id = `${Date.now()}-${Math.random()}`
  feed = new VibestFeed(host, () => this.renew())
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
