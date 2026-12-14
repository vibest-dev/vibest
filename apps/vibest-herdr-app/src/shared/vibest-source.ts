import net from "net"

import type { Attention } from "@vibest/schema/attention"
import { MACHINE_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import type { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import { projectNotesPath } from "@vibest/schema/project-folder"
import type { AsyncContext } from "gpui-kit"
import { appHome, home, readTextFile, setShared, shared } from "herdr"

import { refusalFrom, VibestdError } from "./refusal.ts"
import { addTurnReply, FollowedReplies, type ReplyRun, type TurnReply } from "./turn-replies.ts"
import { type OperationId, type Payload, type RequestArgs, ROUTES, type Success, target } from "./vibest-api.ts"
import {
  auth,
  CONNECTING,
  type FeedHost,
  HARNESSES,
  ISSUES,
  REPLIES,
  RETRY_MS,
  type Server,
  STATE,
  VibestFeed,
} from "./vibest-feed.ts"
import { type HarnessList, LOCAL, type SessionReply, type VibestState } from "./vibest-model.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { LEASE_MS, leaseStep, parseLease, type WatchLease } from "./watch-lease.ts"
import { harnessListsOf, issuesOf, type Lists, repliesOf, viewOf, watchState } from "./watch-state.ts"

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

export const stopSession = async (sessionId: string, machine: string): Promise<void> => {
  await call("session.stop", { params: { sessionId }, machine })
}

export const archiveSession = async (sessionId: string, machine: string): Promise<void> => {
  await call("session.archive", { params: { sessionId }, payload: {}, machine })
}

export const markSeen = async (sessionId: string, machine: string, finishedTurns: number): Promise<void> => {
  await call("session.seen", { params: { sessionId }, payload: { finishedTurns }, machine })
}

export const archiveProject = async (projectId: string, machine: string, force = false): Promise<void> => {
  await call("project.archive", { params: { projectId }, payload: force ? { force: true } : {}, machine })
}

export const addProject = async (directory: string): Promise<string | null> =>
  (await call("project.add", { payload: { directory } }))?.projectId ?? null

export const addMachine = async (name: string, target: string): Promise<void> => {
  await call("machine.add", { payload: { name, target: { type: "ssh", destination: target } } })
}

export const replyAttention = async (
  projectId: string,
  machine: string,
  attentionId: string,
  message: string,
): Promise<void> => {
  await call("attention.resolve", { payload: { attentionId, message }, projectId, machine })
}

export const attentionUi = async (
  projectId: string,
  machine: string,
  attentionId: string,
): Promise<Success<"experimental.attention.ui"> | null> =>
  call("experimental.attention.ui", { params: { attentionId }, projectId, machine })

export const resolveAttention = async (projectId: string, machine: string, attentionId: string): Promise<void> => {
  await call("attention.resolve", { payload: { attentionId }, projectId, machine })
}

export interface ProjectSnapshot {
  readonly issues: VibestIssue[]
  readonly attention: VibestAttention[]
  readonly info: Project.Folder | null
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

export const projectSnapshot = async (projectId: string, machine: string): Promise<ProjectSnapshot> => {
  const [issues, attention, info] = await Promise.all([
    everyPage((cursor) => call("issue.list", { query: { limit: "500", cursor }, projectId, machine })),
    everyPage((cursor) => call("attention.list", { query: { limit: "500", cursor }, projectId, machine })),
    call("project.current", { projectId, machine }),
  ])

  const notes = info === null ? null : await notesText(info.directory, machine)

  return { issues, attention, info, notes }
}

const LIMIT = "500"

const lists = async (machine: string): Promise<Lists> => {
  const local = machine === LOCAL

  const [projects, sessions, statuses, harnesses, machines, ping] = await Promise.all([
    everyPage((cursor) => call("project.list", { query: { limit: LIMIT, cursor }, machine })),
    everyPage((cursor) =>
      call("session.list", { query: { allProjects: "true", unarchived: "true", limit: LIMIT, cursor }, machine }),
    ),
    call("session.status", { machine }),
    call("harness.list", { machine }),
    local ? call("machine.list") : undefined,
    local ? call("server.ping") : undefined,
  ])

  return {
    projects,
    sessions,
    statuses: Object.values(statuses ?? {}),
    harnesses: harnesses?.data ?? [],
    ...(machines !== undefined && { machines: machines?.data ?? [] }),
    ...(ping !== undefined && { machineKind: ping?.machineKind ?? null }),
  }
}

const LEASE = SIGNAL.watchLease

const host: FeedHost = {
  server,
  connect: (port) => net.connect("127.0.0.1", port),
  read: (key) => String(shared(key) ?? ""),
  write: setShared,
  lists,
}

export class SharedVibestState {
  raw = ""
  value: VibestState = viewOf("", CONNECTING)
  listsRaw = ""
  lists: readonly HarnessList[] = []
  issuesRaw = ""
  issueList: readonly VibestIssue[] = []
  repliesRaw = ""
  replyList: readonly SessionReply[] = []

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

  get issues(): readonly VibestIssue[] {
    const raw = String(shared(ISSUES) ?? "")

    if (raw !== this.issuesRaw) {
      this.issuesRaw = raw
      this.issueList = issuesOf(raw)
    }

    return this.issueList
  }

  get replies(): readonly SessionReply[] {
    const raw = String(shared(REPLIES) ?? "")

    if (raw !== this.repliesRaw) {
      this.repliesRaw = raw
      this.replyList = repliesOf(raw)
    }

    return this.replyList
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
    return watchState(this.owning ? this.feed.state : this.seen.state)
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
  live = new SharedVibestState()

  get replies(): readonly TurnReply[] {
    const sessionId = this.followed.following

    return this.live.replies
      .flatMap((each) => (each.sessionId === sessionId ? [each.reply] : []))
      .reduce(addTurnReply, [...this.followed.replies])
  }

  get failed(): boolean {
    return this.followed.failed
  }

  follow(sessionId: string | null, cx: AsyncContext, machine = LOCAL): void {
    const run = this.followed.follow(sessionId, machine)

    if (run !== null) this.start(run, cx)
  }

  start(run: ReplyRun, cx: AsyncContext): void {
    if (!this.followed.isLive(run)) return

    cx.spawn(async (task) => {
      const read = await this.readLog(run, task).then(
        () => true,
        () => false,
      )

      if (read) return

      if (this.followed.fail(run)) task.notify()

      task.timer.after(RETRY_MS, (again) => this.start(run, again))
    })
  }

  async readLog(run: ReplyRun, cx: AsyncContext): Promise<void> {
    for (;;) {
      const after = this.followed.seq

      const page = await call("experimental.session.log", {
        params: { sessionId: run.sessionId },
        query: { limit: "500", after: after > 0 ? String(after) : undefined },
        machine: run.machine,
      })

      if (page === null || !this.followed.isLive(run)) return

      if (this.followed.take(run, page.data)) cx.notify()

      if (page.cursor.next === undefined) return
    }
  }
}
