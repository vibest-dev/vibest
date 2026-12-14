import { type VibestEnvironment, type VibestProject, type VibestSession, type VibestState } from "./vibest-model.ts"

export const LOCAL = "00000000-0000-4000-8000-000000000001"
export const MINI = "00000000-0000-4000-8000-000000000002"
export const DEVBOX = "00000000-0000-4000-8000-000000000003"

const MIN = 60_000

const SESSION_INFO: VibestSession["session"] = {
  environmentId: LOCAL,
  sessionId: "ses_1",
  projectId: "prj_1",
  parentSessionId: null,
  title: "",
  agent: "general",
  harness: "claude",
  provider: null,
  model: null,
  runtime: "herdr",
  directory: "",
  terminal: null,
  to: [],
  task: null,
  execution: null,
  state: "idle",
  createdAt: 0,
  activeAt: 0,
}

export type SessionFields = Partial<VibestSession["session"] & Omit<VibestSession, "session" | "local">>

export const sessionOf = ({
  parent,
  address = null,
  status = "idle",
  finishedTurns = null,
  branch = "",
  ...info
}: SessionFields = {}): VibestSession => ({
  session: {
    ...SESSION_INFO,
    ...(address !== null && { runtime: "hc", terminal: { runtime: "hc", target: { address } } }),
    ...info,
  },
  local: (info.environmentId ?? LOCAL) === LOCAL,
  parent: parent === undefined ? (info.parentSessionId ?? null) : parent,
  address,
  status,
  finishedTurns,
  branch,
})

const PROJECT_INFO: VibestProject["project"] = {
  projectId: "prj_1",
  directory: "/",
  archivedAt: null,
  repositories: [],
}

export type ProjectFields = Partial<VibestProject["project"] & Omit<VibestProject, "project">>

export const projectOf = ({ environmentId = LOCAL, changedAt = 0, ...info }: ProjectFields = {}): VibestProject => ({
  project: { ...PROJECT_INFO, ...info },
  environmentId,
  changedAt,
})

export const environmentOf = (
  environmentId: string,
  name: string,
  status: VibestEnvironment["status"],
  why?: string,
): VibestEnvironment => ({
  name,
  environmentId,
  target: { type: "ssh", destination: name },
  status,
  ...(why !== undefined && { why }),
})

const project = (
  projectId: string,
  environmentId: string,
  directory: string,
  identities: readonly (string | null)[],
): VibestProject =>
  projectOf({
    projectId,
    environmentId,
    directory,
    repositories: identities.map((identity, i) => ({
      path: identities.length > 1 ? `${directory}/r${i}` : directory,
      identity,
    })),
  })

const session = (
  projectId: string,
  environmentId: string,
  name: string,
  status: VibestSession["status"],
  ago: number,
  now: number,
  sessionId = `${projectId}-${name.toLowerCase().replaceAll(" ", "-")}`,
): VibestSession =>
  sessionOf({
    sessionId,
    projectId,
    environmentId,
    parentSessionId: name === "entry" ? null : `${projectId}-entry`,
    title: name,
    agent: name === "entry" ? "coordinator" : "general",
    createdAt: now - ago * MIN,
    activeAt: now - ago * MIN,
    status,
    branch: name === "entry" ? "main" : `feat/${name.toLowerCase().replaceAll(" ", "-")}`,
  })

export const mockState = (now: number): VibestState => ({
  note: "Mock data",
  localEnvironmentId: LOCAL,
  localKind: null,
  environments: [
    { ...environmentOf(MINI, "mac-mini", "connected"), here: [{ runtime: "hc", visible: true, as: "mini-hc" }] },
    environmentOf(DEVBOX, "devbox", "unreachable", "devbox runs an older vibest; run vibest upgrade there"),
  ],
  projects: [
    project("p-vibest", LOCAL, "/Users/me/code/vibest", ["github.com/acme/vibest"]),
    project("m-vibest", MINI, "/Volumes/SSD/vibest", ["github.com/acme/vibest"]),
    project("p-fork", LOCAL, "/Users/me/forks/vibest", ["github.com/me/vibest"]),
    project("p-shop", LOCAL, "/Users/me/work/shop", ["git.example.com/shop/web", "git.example.com/shop/api"]),
    project("p-notes", LOCAL, "/Users/me/notes", [null]),
  ],
  sessions: [
    session("p-vibest", LOCAL, "entry", "working", 1, now, "p-vibest-entry"),
    session("p-vibest", LOCAL, "Fix slow session list", "working", 3, now),
    session("p-vibest", LOCAL, "Review web hub PR", "unseen_turn", 12, now),
    session("m-vibest", MINI, "entry", "idle", 40, now, "m-vibest-entry"),
    session("m-vibest", MINI, "Loopback WebSocket for Watch", "working", 2, now),
    session("p-fork", LOCAL, "entry", "idle", 300, now, "p-fork-entry"),
    session("p-shop", LOCAL, "entry", "idle", 30, now, "p-shop-entry"),
    session("p-shop", LOCAL, "Checkout page copy", "blocked", 5, now),
    session("p-notes", LOCAL, "entry", "idle", 600, now, "p-notes-entry"),
  ],
})
