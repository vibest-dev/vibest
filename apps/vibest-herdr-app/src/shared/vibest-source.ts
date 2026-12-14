import net from "net"

import type { Attention } from "@vibest/schema/attention"
import type { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import { projectNotesPath } from "@vibest/schema/project-folder"
import type { AsyncContext } from "gpui-kit"
import { appHome, home, readTextFile, setShared, shared } from "herdr"

import { refusalFrom, VibestdError } from "./refusal.ts"
import { addTurnReply, FollowedReplies, type ReplyRun } from "./turn-replies.ts"
import { type OperationId, type Payload, type RequestArgs, requestFor, type Success } from "./vibest-api.ts"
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
import {
  type HarnessList,
  sameSession,
  type SessionRef,
  type IssueUpdate,
  type SessionReply,
  type TurnReply,
  type VibestState,
} from "./vibest-model.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { LEASE_MS, leaseStep, parseLease, type WatchLease } from "./watch-lease.ts"
import {
  harnessListsOf,
  issuesOf,
  type Lists,
  pendingEnvironments,
  repliesOf,
  viewOf,
  watchState,
} from "./watch-state.ts"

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

export type VibestAttention = typeof Attention.Info.Encoded & { readonly environmentId: string }

export { VibestdError }

const call = async <Id extends OperationId>(id: Id, ...args: RequestArgs<Id>): Promise<Success<Id> | null> => {
  const d = await server()

  if (!d) throw new Error("vibestd is not running")
  const { path, init } = requestFor(auth(d), id, ...args)
  const response = await fetch(`${d.url}${path}`, init)
  const text = await response.text()

  if (!response.ok)
    throw refusalFrom(response.status, text.startsWith("{") ? JSON.parse(text) : text === "" ? null : { message: text })

  const reply: Success<Id> | null = text === "" ? null : JSON.parse(text)

  return reply
}

export const launch = async (
  projectId: string,
  payload: Payload<"session.launch">,
  environmentId: string,
): Promise<SessionRef | null> => {
  const result = await call("session.launch", { payload, environmentId, projectId })

  return result === null ? null : { environmentId, sessionId: result.sessionId }
}

export const sendMessage = async ({ sessionId, environmentId }: SessionRef, text: string): Promise<void> => {
  await call("session.send", { params: { sessionId }, payload: { text }, environmentId })
}

export const stopSession = async ({ sessionId, environmentId }: SessionRef): Promise<void> => {
  await call("session.stop", { params: { sessionId }, environmentId })
}

export const archiveSession = async ({ sessionId, environmentId }: SessionRef): Promise<void> => {
  await call("session.archive", { params: { sessionId }, payload: {}, environmentId })
}

export const markSeen = async ({ sessionId, environmentId }: SessionRef, finishedTurns: number): Promise<void> => {
  await call("session.seen", { params: { sessionId }, payload: { finishedTurns }, environmentId })
}

export const archiveProject = async (projectId: string, environmentId: string, force = false): Promise<void> => {
  await call("project.archive", { params: { projectId }, payload: force ? { force: true } : {}, environmentId })
}

export const addProject = async (directory: string): Promise<string | null> =>
  (await call("project.add", { payload: { directory } }))?.projectId ?? null

export const addEnvironment = async (name: string, target: string): Promise<void> => {
  await call("environment.add", { payload: { name, target: { type: "ssh", destination: target } } })
}

export const replyAttention = async (
  projectId: string,
  environmentId: string,
  attentionId: string,
  message: string,
): Promise<void> => {
  await call("attention.resolve", { payload: { attentionId, message }, projectId, environmentId })
}

export const attentionUi = async (
  projectId: string,
  environmentId: string,
  attentionId: string,
): Promise<Success<"experimental.attention.ui"> | null> =>
  call("experimental.attention.ui", { params: { attentionId }, projectId, environmentId })

export const resolveAttention = async (
  projectId: string,
  environmentId: string,
  attentionId: string,
): Promise<void> => {
  await call("attention.resolve", { payload: { attentionId }, projectId, environmentId })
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

export const projectSnapshot = async (
  projectId: string,
  environmentId: string,
  machine: string | null | undefined,
): Promise<ProjectSnapshot> => {
  const [issues, attention, info] = await Promise.all([
    everyPage((cursor) => call("issue.list", { query: { limit: "500", cursor }, projectId, environmentId })),
    everyPage((cursor) => call("attention.list", { query: { limit: "500", cursor }, projectId, environmentId })),
    call("project.current", { projectId, environmentId }),
  ])

  const notes =
    info === null || machine === undefined
      ? null
      : await readTextFile(projectNotesPath(info.directory), { on: machine })

  return { issues, attention: attention.map((item) => ({ ...item, environmentId })), info, notes }
}

const LIMIT = "500"

const lists = async (environmentId: string, local: boolean): Promise<Lists> => {
  const [projects, sessions, statuses, harnesses, ping] = await Promise.all([
    everyPage((cursor) => call("project.list", { query: { limit: LIMIT, cursor }, environmentId })),
    everyPage((cursor) =>
      call("session.list", { query: { allProjects: "true", unarchived: "true", limit: LIMIT, cursor }, environmentId }),
    ),
    call("session.status", { environmentId }),
    call("harness.list", { environmentId }),
    local ? call("server.ping") : undefined,
  ])

  return {
    projects,
    sessions,
    statuses: Object.values(statuses ?? {}),
    harnesses: harnesses?.data ?? [],
    ...(ping !== undefined && { localKind: ping?.kind ?? null }),
  }
}

const LEASE = SIGNAL.watchLease

const host: FeedHost = {
  server,
  connect: (port) => net.connect("127.0.0.1", port),
  read: (key) => String(shared(key) ?? ""),
  write: setShared,
  inventory: async () => {
    const inventory = await call("environment.list")

    if (!inventory?.environmentId) throw new Error("Missing serving environment ID")

    return inventory
  },
  lists,
}

export class SharedVibestState {
  raw = ""
  value: VibestState = viewOf("", CONNECTING)
  listsRaw = ""
  lists: readonly HarnessList[] = []
  issuesRaw = ""
  issueList: readonly IssueUpdate[] = []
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

  get issues(): readonly IssueUpdate[] {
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

  get pendingEnvironments(): ReadonlySet<string> | null {
    return this.owning
      ? pendingEnvironments(this.feed.state, this.feed.state.harnesses)
      : pendingEnvironments(this.seen.state, this.seen.harnesses)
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
    const ref = this.followed.following

    return this.live.replies
      .flatMap((each) => (ref && sameSession(each, ref) ? [each.reply] : []))
      .reduce(addTurnReply, [...this.followed.replies])
  }

  get failed(): boolean {
    return this.followed.failed
  }

  follow(ref: SessionRef | null, cx: AsyncContext): void {
    const run = this.followed.follow(ref)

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
        environmentId: run.environmentId,
        query: { limit: "500", after: after > 0 ? String(after) : undefined },
      })

      if (page === null || !this.followed.isLive(run)) return

      if (this.followed.take(run, page.data)) cx.notify()

      if (page.cursor.next === undefined) return
    }
  }
}
