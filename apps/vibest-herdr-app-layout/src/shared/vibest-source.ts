import net from "net"

import type { Project } from "@vibest/schema/project"
import { projectNotesPath } from "@vibest/schema/project-folder"
import type { VibestAttention, VibestIssue, VibestIssueStatus } from "@vibest/state/project-focus"
import {
  type HarnessList,
  type SessionRef,
  type IssueUpdate,
  type SessionReply,
  type VibestState,
} from "@vibest/state/vibest-model"
import {
  harnessListsOf,
  issuesOf,
  type Lists,
  pendingEnvironments,
  placed,
  repliesOf,
  viewOf,
  watchState,
} from "@vibest/state/watch-state"
import type { AsyncContext } from "gpui-kit"
import { appHome, home, readTextFile, setShared, shared, terminals } from "herdr"

import { httpClient } from "./http-client.ts"
import type { HubAutomation, HubData } from "./hub-data.ts"
import { refusalFrom, VibestdError } from "./refusal.ts"
import { type OperationId, type Payload, type RequestArgs, requestFor, type Success } from "./vibest-api.ts"
import {
  auth,
  CONNECTING,
  type FeedHost,
  HARNESSES,
  ISSUES,
  REPLIES,
  type Server,
  STATE,
  VibestFeed,
} from "./vibest-feed.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { LEASE_MS, leaseStep, parseLease, type WatchLease } from "./watch-lease.ts"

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

export { VibestdError }

const call = async <Id extends OperationId>(id: Id, ...args: RequestArgs<Id>): Promise<Success<Id> | null> => {
  const d = await server()

  if (!d) throw new Error("vibestd is not running")
  const { path, init } = requestFor(auth(d), id, ...args)
  const { status, text } = await httpClient(() => net.connect("127.0.0.1", d.port)).send(path, init)

  if (status < 200 || status > 299)
    throw refusalFrom(status, text.startsWith("{") ? JSON.parse(text) : text === "" ? null : { message: text })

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

export const stopSession = async ({ sessionId, environmentId }: SessionRef): Promise<void> => {
  await call("session.stop", { params: { sessionId }, environmentId })
}

export const archiveProject = async (projectId: string, environmentId: string, force = false): Promise<void> => {
  await call("project.archive", { params: { projectId }, payload: force ? { force: true } : {}, environmentId })
}

export const addProject = async (directory: string): Promise<string | null> =>
  (await call("project.add", { payload: { directory } }))?.projectId ?? null

export const replyAttention = async (
  projectId: string,
  environmentId: string,
  attentionId: string,
  message: string,
): Promise<void> => {
  await call("attention.resolve", { payload: { attentionId, message }, projectId, environmentId })
}

export const resolveAttention = async (
  projectId: string,
  environmentId: string,
  attentionId: string,
): Promise<void> => {
  await call("attention.resolve", { payload: { attentionId }, projectId, environmentId })
}

export const attentionUi = async (
  projectId: string,
  environmentId: string,
  attentionId: string,
): Promise<Success<"experimental.attention.ui"> | null> =>
  call("experimental.attention.ui", { params: { attentionId }, projectId, environmentId })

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

export const updateIssue = async (
  { issueId, projectId }: VibestIssue,
  environmentId: string,
  payload: { title: string } | { status: VibestIssueStatus },
): Promise<void> => {
  await call("issue.update", { params: { issueId }, projectId, environmentId, payload })
}

export const sessionResult = async ({ sessionId, environmentId }: SessionRef) =>
  call("session.get", { params: { sessionId }, environmentId })

export const linkedSession = async ({ sessionId, environmentId }: SessionRef) =>
  (await call("session.get", { params: { sessionId }, environmentId }))?.session

export const worktreeOwners = async (projectId: string, environmentId: string) => {
  const page = await call("worktree.list", { projectId, environmentId })

  return (
    page?.data.flatMap((project) =>
      project.worktrees.flatMap((tree) => tree.sessions.map((s) => ({ directory: tree.path, title: s.title }))),
    ) ?? []
  )
}

export const issueOf = async (projectId: string, environmentId: string, issueId: string) =>
  (await call("issue.get", { params: { issueId }, projectId, environmentId }))?.issue ?? null

export const projectIssues = (projectId: string, environmentId: string) =>
  everyPage((cursor) => call("issue.list", { query: { limit: "500", cursor }, projectId, environmentId }))

export const projectSnapshot = async (
  projectId: string,
  environmentId: string,
  machine: string | null | undefined,
): Promise<ProjectSnapshot> => {
  const [issues, attention, info] = await Promise.all([
    projectIssues(projectId, environmentId),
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

const NOTHING: HubData = { attention: [], automations: [] }

const environmentHub = async (environmentId: string): Promise<HubData> => {
  const [attention, automations] = await Promise.all([
    everyPage((cursor) => call("attention.list", { query: { limit: LIMIT, cursor }, environmentId })),
    everyPage((cursor) => call("automation.list", { query: { limit: LIMIT, cursor }, environmentId })),
  ])

  return {
    attention: attention.map((item) => ({ ...item, environmentId })),
    automations: automations.map((item) => ({ ...item, environmentId })),
  }
}

export const hubSnapshot = async (environmentIds: readonly string[]): Promise<HubData> => {
  const each = await Promise.all(environmentIds.map((id) => environmentHub(id).catch(() => NOTHING)))

  return {
    attention: each.flatMap((data) => data.attention).sort((a, b) => b.updatedAt - a.updatedAt),
    automations: each.flatMap((data) => data.automations),
  }
}

export type AutomationStep = "pause" | "resume" | "run"

export const stepAutomation = async (step: AutomationStep, { automationId, environmentId }: HubAutomation) => {
  const request = { params: { automationId }, environmentId }

  if (step === "pause") await call("automation.pause", request)
  else if (step === "resume") await call("automation.resume", request)
  else await call("automation.runNow", request)
}

const lists = async (environmentId: string, local: boolean): Promise<Lists> => {
  const [projects, sessions, statuses, harnesses, ping] = await Promise.all([
    everyPage((cursor) => call("project.list", { query: { limit: LIMIT, cursor }, environmentId })),
    everyPage((cursor) =>
      call("session.list", { query: { allProjects: "true", limit: LIMIT, cursor }, environmentId }),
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

const sessionTerminals = (): ReadonlyMap<string, string> =>
  new Map(terminals().flatMap((t) => (t.labels?.["vibest.session"] ? [[t.labels["vibest.session"], t.address]] : [])))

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

    return placed(this.value, sessionTerminals())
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
    return watchState(this.owning ? placed(this.feed.state, sessionTerminals()) : this.seen.state)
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
