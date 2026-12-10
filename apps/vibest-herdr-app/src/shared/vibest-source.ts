import net from "net"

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
import { type OperationId, type Payload, type RequestArgs, ROUTES, type Success, target } from "./vibest-api.ts"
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
  const text = await readTextFile(`${home}/vibestd.json`)

  return text === null || text.trim() === "" ? null : (JSON.parse(text).http ?? null)
}

export type VibestIssueStatus = Issue.Status

export type VibestIssue = typeof Issue.Info.Encoded

export type VibestAttention = typeof Attention.Info.Encoded

export type VibestProjectInfo = typeof ProjectInfoResult.Type

export { VibestdError }

interface Target {
  readonly machine?: string
  readonly projectId?: string
}

const call = async <Id extends OperationId>(
  id: Id,
  ...[request]: RequestArgs<Id, Target>
): Promise<Success<Id> | null> => {
  const d = await server()

  if (!d) throw new Error("vibestd is not running")

  const machine = request?.machine ?? LOCAL
  const projectId = request?.projectId

  const headers = {
    ...auth(d),
    ...(projectId !== undefined && { [PROJECT_HEADER]: projectId }),
    ...(machine !== LOCAL && { [MACHINE_HEADER]: machine }),
  }

  const method = ROUTES[id][0]

  const init: ShellFetchOptions =
    request?.payload === undefined
      ? { method, headers }
      : { method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(request.payload) }

  const response = await fetch(`${d.url}${target(id, request)}`, init)
  const text = await response.text()

  if (!response.ok)
    throw refusalFrom(response.status, text.startsWith("{") ? JSON.parse(text) : text === "" ? null : { message: text })

  const reply: Success<Id> | null = text === "" ? null : JSON.parse(text)

  return reply
}

export const launch = async (
  projectId: string,
  payload: Payload<"session.launch">,
  machine: string,
): Promise<string | null> => (await call("session.launch", { payload, machine, projectId }))?.sessionId ?? null

export const sendMessage = async (sessionId: string, machine: string, text: string): Promise<void> => {
  await call("session.send", { params: { sessionId }, payload: { text }, machine })
}

export const markSeen = async (sessionId: string, machine: string, finishedTurns: number): Promise<void> => {
  await call("session.seen", { params: { sessionId }, payload: { finishedTurns }, machine })
}

const harnessInfos = async (machine: string): Promise<readonly HarnessInfo[]> =>
  (await call("harness.list", { machine }))?.data ?? []

export const archiveProject = async (projectId: string, machine: string, force = false): Promise<void> => {
  await call("project.archive", { params: { projectId }, payload: force ? { force: true } : {}, machine })
}

export const addProject = async (directory: string): Promise<string | null> =>
  (await call("project.add", { payload: { directory } }))?.projectId ?? null

export const addMachine = async (name: string, target: string): Promise<void> => {
  await call("machine.add", { payload: { name, target } })
}

export const replyAttention = async (projectId: string, attentionId: string, message: string): Promise<void> => {
  await call("attention.reply", { params: { attentionId }, payload: { message }, projectId })
}

export const resolveAttention = async (projectId: string, attentionId: string): Promise<void> => {
  await call("attention.resolve", { payload: { attentionId }, projectId })
}

export interface ProjectSnapshot {
  readonly issues: VibestIssue[]
  readonly attention: VibestAttention[]
  readonly info: VibestProjectInfo | null
  readonly notes: string | null
}

interface Page<T> {
  readonly data: readonly T[]
  readonly cursor: { readonly next?: string }
}

const everyPage = async <T>(page: (cursor?: string) => Promise<Page<T> | null>, cursor?: string): Promise<T[]> => {
  const current = await page(cursor)
  const rest = current?.cursor.next === undefined ? [] : await everyPage(page, current.cursor.next)

  return [...(current?.data ?? []), ...rest]
}

const notesText = (directory: string, machine: string) =>
  readTextFile(projectNotesPath(directory), { on: machine === LOCAL ? null : machine })

export const projectNotes = async (projectId: string, machine: string): Promise<string | null> => {
  const info = await call("project.current", { machine, projectId })

  return info === null ? null : notesText(info.directory, machine)
}

export const projectSnapshot = async (projectId: string): Promise<ProjectSnapshot> => {
  const [issues, attention, info] = await Promise.all([
    everyPage((cursor) => call("issue.list", { query: { limit: "500", cursor }, projectId })),
    everyPage((cursor) => call("attention.list", { query: { limit: "500", cursor }, projectId })),
    call("project.current", { projectId }),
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

  async readLog(run: ReplyRun, cx: AsyncContext): Promise<void> {
    for (;;) {
      const after = this.followed.seq

      const page = await call("experimental.session.log", {
        params: { sessionId: run.sessionId },
        query: { limit: "500", after: after > 0 ? String(after) : undefined },
      })

      if (page === null || !this.followed.isLive(run)) return

      if (this.followed.take(run, page.data)) cx.notify()

      if (page.cursor.next === undefined) return
    }
  }

  async read(run: ReplyRun, cx: AsyncContext): Promise<boolean> {
    const d = await server()

    if (!d) return false

    await this.readLog(run, cx)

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
