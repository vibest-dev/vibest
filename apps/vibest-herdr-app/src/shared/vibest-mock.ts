import type { Project } from "@vibest/schema/project"
import type { Session } from "@vibest/schema/session"

import { LOCAL, type VibestMachine, type VibestProject, type VibestSession, type VibestState } from "./vibest-model.ts"

const MIN = 60_000

const SESSION_INFO: Session.Info = JSON.parse(
  '{"sessionId":"ses_1","projectId":"prj_1","parentSessionId":null,"title":"","agent":"general","harness":"claude",' +
    '"provider":null,"model":null,"runtime":"herdr","directory":"","terminal":null,"to":[],"task":null,"execution":null,' +
    '"state":"idle","createdAt":0,"activeAt":0}',
)

export type SessionFields = Partial<Session.Info & Omit<VibestSession, "session">>

export const sessionOf = ({
  machine = LOCAL,
  parent,
  address = null,
  status = "idle",
  finishedTurns = null,
  branch = "",
  ...info
}: SessionFields = {}): VibestSession => ({
  session: { ...SESSION_INFO, ...info },
  machine,
  parent: parent === undefined ? (info.parentSessionId ?? null) : parent,
  address,
  status,
  finishedTurns,
  branch,
})

const PROJECT_INFO: Project.Info = JSON.parse(
  '{"projectId":"prj_1","directory":"/","archivedAt":null,"repositories":[]}',
)

export type ProjectFields = Partial<Project.Info & Omit<VibestProject, "project">>

export const projectOf = ({ machine = LOCAL, changedAt = 0, ...info }: ProjectFields = {}): VibestProject => ({
  project: { ...PROJECT_INFO, ...info },
  machine,
  changedAt,
})

export const machineOf = (name: string, status: VibestMachine["status"], why?: string): VibestMachine => ({
  name,
  machineId: name,
  target: { type: "ssh", destination: name },
  status,
  ...(why !== undefined && { why }),
})

const project = (
  projectId: string,
  machine: string,
  directory: string,
  identities: readonly (string | null)[],
): VibestProject =>
  projectOf({
    projectId,
    machine,
    directory,
    repositories: identities.map((identity, i) => ({
      path: identities.length > 1 ? `${directory}/r${i}` : directory,
      identity,
    })),
  })

const session = (
  projectId: string,
  machine: string,
  name: string,
  status: VibestSession["status"],
  ago: number,
  now: number,
  sessionId = `${projectId}-${name.toLowerCase().replaceAll(" ", "-")}`,
): VibestSession =>
  sessionOf({
    sessionId,
    projectId,
    machine,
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
  machineKind: null,
  machines: [
    machineOf("mac-mini", "connected"),
    machineOf("devbox", "unreachable", "devbox runs an older vibest; run vibest upgrade there"),
  ],
  projects: [
    project("p-vibest", LOCAL, "/Users/me/code/vibest", ["github.com/acme/vibest"]),
    project("m-vibest", "mac-mini", "/Volumes/SSD/vibest", ["github.com/acme/vibest"]),
    project("p-fork", LOCAL, "/Users/me/forks/vibest", ["github.com/me/vibest"]),
    project("p-shop", LOCAL, "/Users/me/work/shop", ["git.example.com/shop/web", "git.example.com/shop/api"]),
    project("p-notes", LOCAL, "/Users/me/notes", [null]),
  ],
  sessions: [
    session("p-vibest", LOCAL, "entry", "working", 1, now, "p-vibest-entry"),
    session("p-vibest", LOCAL, "Fix slow session list", "working", 3, now),
    session("p-vibest", LOCAL, "Review web hub PR", "unseen_turn", 12, now),
    session("m-vibest", "mac-mini", "entry", "idle", 40, now, "m-vibest-entry"),
    session("m-vibest", "mac-mini", "Loopback WebSocket for Watch", "working", 2, now),
    session("p-fork", LOCAL, "entry", "idle", 300, now, "p-fork-entry"),
    session("p-shop", LOCAL, "entry", "idle", 30, now, "p-shop-entry"),
    session("p-shop", LOCAL, "Checkout page copy", "blocked", 5, now),
    session("p-notes", LOCAL, "entry", "idle", 600, now, "p-notes-entry"),
  ],
})
