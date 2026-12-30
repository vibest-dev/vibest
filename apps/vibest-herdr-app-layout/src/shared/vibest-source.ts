import net from "net"

import type { Project } from "@vibest/schema/project"
import { projectNotesPath } from "@vibest/schema/project-folder"
import type { OpenRequest } from "@vibest/state/asked"
import type { HubAutomation } from "@vibest/state/automations"
import { earlierConversations } from "@vibest/state/earlier"
import type { VibestIssue, VibestIssueStatus } from "@vibest/state/project-focus"
import { withRemoteHelpers } from "@vibest/state/project-groups"
import type { StartIssue } from "@vibest/state/project-page"
import {
  type HarnessList,
  type SessionRef,
  type IssueUpdate,
  type SessionReply,
  type VibestState,
} from "@vibest/state/vibest-model"
import { harnessListsOf, issuesOf, placed, repliesOf, type Rows, viewOf } from "@vibest/state/watch-state"
import type { AsyncContext } from "gpui-kit"
import { appHome, home, readTextFile, setShared, shared, terminals } from "herdr"

import { leadingInHc } from "./hc-tabs.ts"
import { httpClient } from "./http-client.ts"
import { openRequests } from "./hub-data.ts"
import { refusalFrom, unknownTo, VibestdError } from "./refusal.ts"
import { decodeCloneBlock, SseResponse } from "./sse.ts"
import { type OperationId, type Payload, type RequestArgs, requestFor, type Success } from "./vibest-api.ts"
import {
  auth,
  CONNECTING,
  type FeedHost,
  type FeedLists,
  HARNESSES,
  ISSUES,
  REPLIES,
  type Server,
  STATE,
  VibestFeed,
} from "./vibest-feed.ts"
import { SIGNAL } from "./view-state-slots.ts"

interface FeedConfig {
  readonly home?: string
}

export const vibestHome = async (): Promise<string> => {
  const text = await readTextFile(`${appHome()}/vibest.json`)
  const config: FeedConfig = text === null ? {} : JSON.parse(text)

  return config.home ?? `${home()}/.vibest`
}

const server = async (): Promise<Server | null> => {
  const home = await vibestHome()
  const text = await readTextFile(`${home}/vibestd.json`)

  return text === null || text.trim() === "" ? null : (JSON.parse(text).http ?? null)
}

export { unknownTo, VibestdError }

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

export const markSeen = async ({ sessionId, environmentId }: SessionRef): Promise<void> => {
  await call("session.markSeen", { params: { sessionId }, environmentId })
}

export const sessionRequests = async ({ sessionId, environmentId }: SessionRef) => {
  const session = { params: { sessionId }, environmentId }

  const [permissions, forms] = await Promise.all([
    call("experimental.session.permission.list", session),
    call("experimental.session.form.list", session),
  ])

  return [...(permissions?.data ?? []), ...(forms?.data ?? [])]
}

export type SessionAnswer =
  | Payload<"experimental.session.permission.reply">
  | Payload<"experimental.session.form.reply">

export const answerSession = async (
  { sessionId, environmentId, requestId }: OpenRequest,
  payload: SessionAnswer,
): Promise<void> => {
  if ("decision" in payload)
    await call("experimental.session.permission.reply", { environmentId, params: { sessionId, requestId }, payload })
  else
    await call("experimental.session.form.reply", { environmentId, params: { sessionId, formId: requestId }, payload })
}

export const sendMessage = async ({ sessionId, environmentId }: SessionRef, text: string): Promise<void> => {
  await call("session.send", { params: { sessionId }, payload: { text }, environmentId })
}

export const handoffSession = async (
  { sessionId, environmentId }: SessionRef,
  payload: Payload<"session.handoff">,
): Promise<void> => {
  await call("session.handoff", { params: { sessionId }, payload, environmentId })
}

export const archiveSession = async (
  { sessionId, environmentId }: SessionRef,
  payload: Payload<"session.archive"> = {},
) => call("session.archive", { params: { sessionId }, payload, environmentId })

export const everTalked = async (): Promise<boolean> =>
  ((await call("session.list", { query: { allProjects: "true", stopped: "true", limit: "1" } }))?.data.length ?? 0) > 0

export const createIssue = async (projectId: string, environmentId: string, title: string) =>
  call("issue.create", { payload: { title }, projectId, environmentId })

export const linkIssue = async (
  { issueId, projectId, environmentId }: StartIssue,
  session: SessionRef,
): Promise<void> => {
  await call("issue.update", { params: { issueId }, payload: { addSessions: [session] }, projectId, environmentId })
}

export const agentRoles = async (environmentId: string) => (await call("agent.list", { environmentId }))?.data ?? []

export const harnessModels = async (harness: string, environmentId: string) =>
  (await call("harness.models", { params: { harness }, environmentId }))?.data ?? []

export const usageLimits = async (environmentId: string) =>
  (await call("experimental.usage.list", { environmentId }))?.data ?? []

export const createAutomation = async (
  projectId: string,
  environmentId: string,
  payload: Payload<"automation.create">,
): Promise<void> => {
  await call("automation.create", { payload, projectId, environmentId })
}

export const removeAutomation = async ({ automationId, environmentId }: HubAutomation): Promise<void> => {
  await call("automation.remove", { params: { automationId }, environmentId })
}

export const archiveProject = async (projectId: string, environmentId: string, force = false): Promise<void> => {
  await call("project.archive", { params: { projectId }, payload: force ? { force: true } : {}, environmentId })
}

export const addProject = async (directory: string, environmentId?: string): Promise<string | null> =>
  (
    await call("project.add", {
      payload: { directory },
      ...(environmentId !== undefined && { environmentId }),
    })
  )?.projectId ?? null

export const listDirectory = async (
  environmentId: string,
  directory?: string,
): Promise<Success<"fs.directory.list"> | null> =>
  call("fs.directory.list", {
    environmentId,
    ...(directory !== undefined && { query: { directory } }),
  })

export const listProjectSuggestions = async (
  environmentId: string,
): Promise<readonly { readonly directory: string }[]> =>
  (await call("project.suggestion.list", { environmentId }))?.data ?? []

export const cloneProject = async (
  environmentId: string,
  payload: Payload<"project.clone">,
  onProgress: (line: string) => void,
  cancelled: () => boolean = () => false,
): Promise<{ readonly projectId: string; readonly directory: string }> => {
  const d = await server()

  if (!d) throw new Error("vibestd is not running")

  const { path, init } = requestFor(auth(d), "project.clone", { environmentId, payload })
  const socket = await httpClient(() => net.connect("127.0.0.1", d.port)).open(path, init)
  const sse = new SseResponse()

  try {
    for (let bytes = await socket.read(); bytes !== null; bytes = await socket.read()) {
      if (cancelled()) throw new Error("Clone cancelled")

      const blocks = sse.blocks(bytes)

      for (const block of blocks) {
        const parsed = decodeCloneBlock(block)

        if (parsed === null) continue

        if (parsed.kind === "failure") throw new Error(parsed.message)

        if (parsed.kind === "progress") {
          onProgress(parsed.line)
          continue
        }

        return { projectId: parsed.projectId, directory: parsed.directory }
      }
    }
  } finally {
    socket.close()
  }

  if (sse.status !== 200) {
    const raw = sse.errorText()

    throw refusalFrom(
      sse.status,
      raw.startsWith("{") ? JSON.parse(raw) : raw.trim() === "" ? null : { message: raw.trim() },
    )
  }

  throw new Error("Clone ended unexpectedly.")
}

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
  readonly info: Project.Folder | null
  readonly notes: string | null | undefined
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

export const linkedSession = async ({ sessionId, environmentId }: SessionRef) =>
  (await call("session.get", { params: { sessionId }, environmentId }))?.session

export const worktreeOwners = async (projectId: string, environmentId: string) => {
  const page = await call("worktree.list", { projectId, environmentId })

  return (
    page?.data.flatMap((project) =>
      project.worktrees.flatMap((tree) =>
        tree.sessions.map((s) => ({ sessionId: s.sessionId, directory: tree.path, title: s.title })),
      ),
    ) ?? []
  )
}

export const issueOf = async (projectId: string, environmentId: string, issueId: string) =>
  (await call("issue.get", { params: { issueId }, projectId, environmentId }))?.issue ?? null

export const projectFolder = async (projectId: string, environmentId: string): Promise<Project.Folder | null> =>
  call("project.current", { projectId, environmentId })

export const projectIssues = (projectId: string, environmentId: string) =>
  everyPage((cursor) => call("issue.list", { query: { limit: "500", cursor }, projectId, environmentId }))

export const projectSnapshot = async (
  projectId: string,
  environmentId: string,
  machine: string | null | undefined,
): Promise<ProjectSnapshot> => {
  const [issues, info] = await Promise.all([
    projectIssues(projectId, environmentId),
    call("project.current", { projectId, environmentId }),
  ])

  const directory = info?.directory

  const notes =
    machine === undefined || directory === undefined
      ? undefined
      : await readTextFile(projectNotesPath(directory), { on: machine })

  return { issues, info, notes }
}

const LIMIT = "500"

export const projectStoppedSessions = (projectId: string, environmentId: string) =>
  everyPage((cursor) =>
    call("session.list", {
      query: { stopped: "true", archived: "false", limit: LIMIT, cursor },
      projectId,
      environmentId,
    }),
  )

export const projectEarlier = async (projectId: string, environmentId: string) => {
  const running = () =>
    everyPage((cursor) =>
      call("session.list", {
        query: { archived: "false", limit: LIMIT, cursor },
        projectId,
        environmentId,
      }),
    )

  const [all, live] = await Promise.all([projectStoppedSessions(projectId, environmentId), running()])

  return earlierConversations(all, live, environmentId)
}

export type AutomationStep = "pause" | "resume" | "run"

export const stepAutomation = async (step: AutomationStep, { automationId, environmentId }: HubAutomation) => {
  const request = { params: { automationId }, environmentId }

  if (step === "pause") await call("automation.pause", request)
  else if (step === "resume") await call("automation.resume", request)
  else await call("automation.runNow", request)
}

const listProjects = (environmentId: string) =>
  everyPage((cursor) => call("project.list", { query: { limit: LIMIT, cursor }, environmentId }))

const rows = async (environmentId: string): Promise<Rows> => {
  const [projects, sessions] = await Promise.all([
    listProjects(environmentId),
    everyPage((cursor) =>
      call("session.list", { query: { allProjects: "true", limit: LIMIT, cursor }, environmentId }),
    ),
  ])

  return { projects, sessions }
}

export const requestProjectsRefresh = (environmentId: string): void => {
  setShared(SIGNAL.refreshProjects, `${environmentId}\n${Date.now()}`)
}

export const takeProjectsRefresh = (): string | null => {
  const raw = String(shared(SIGNAL.refreshProjects) ?? "")

  if (raw === "") return null

  setShared(SIGNAL.refreshProjects, null)
  const environmentId = raw.split("\n")[0] ?? ""

  return environmentId === "" ? null : environmentId
}

const lists: FeedHost["lists"] = async (environmentId, local, known, listed): Promise<FeedLists> => {
  const [{ sessions }, statuses, harnesses, ping, attention, automations] = await Promise.all([
    listed,
    call("session.status", { environmentId }),
    call("harness.list", { environmentId }),
    local ? call("server.ping") : undefined,
    everyPage((cursor) => call("attention.list", { query: { limit: LIMIT, cursor }, environmentId })),
    everyPage((cursor) => call("automation.list", { query: { limit: LIMIT, cursor }, environmentId })),
  ])

  return {
    statuses: Object.values(statuses ?? {}),
    requests: await openRequests(environmentId, sessions, Object.values(statuses ?? {}), sessionRequests, known),
    harnesses: harnesses?.data ?? [],
    ...(ping !== undefined && { localKind: ping?.kind ?? null, vibestdVersion: ping?.version }),
    attention,
    automations,
  }
}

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
  projects: listProjects,
  rows,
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

  get listed(): VibestState {
    const raw = String(shared(STATE) ?? "")

    if (raw !== this.raw) {
      this.raw = raw
      this.value = leadingInHc(withRemoteHelpers(viewOf(raw, CONNECTING)))
    }

    return this.value
  }

  get state(): VibestState {
    return placed(this.listed, sessionTerminals())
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
}

export const startFeed = (cx: AsyncContext): VibestFeed => {
  const feed = new VibestFeed(host)

  feed.start(cx)

  return feed
}
