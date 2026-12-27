import type { AgentStatus } from "@vibest/schema/session"

import type { ProjectGroup } from "./project-groups.ts"
import { projectStatus } from "./project-status.ts"
import { shortPath } from "./start.ts"
import { shownStatus, STATUS_LABEL } from "./vibest-model.ts"

export interface CardPlace {
  readonly machine: string
  readonly folder: string
  readonly iconMachine: string | null
}

export interface ProjectCard {
  readonly places: readonly CardPlace[]
  readonly agents: string
  readonly status: string | null
  readonly lastActive: number | null
}

const FOLDER_MAX = 32

export const folderEnd = (folder: string): string => {
  const parts = folder.split("/").filter((part) => part !== "")

  return parts.length <= 2 ? folder : `…/${parts.slice(-2).join("/")}`
}

export const tailFolder = (folder: string): string => (folder.length <= FOLDER_MAX ? folder : folderEnd(folder))

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const note: Record<AgentStatus, "working" | "needs you" | null> = {
  idle: null,
  working: "working",
  blocked: "needs you",
  done: null,
  error: "needs you",
  unknown: null,
}

const agentsText = (open: number, running: number, waiting: number, away: boolean): string => {
  if (open === 0) return "No agent running"

  if (running + waiting === 0) return away ? plural(open, "agent", "agents") : plural(open, "agent idle", "agents idle")

  return [
    ...(running > 0 ? [plural(running, "agent running", "agents running")] : []),
    ...(waiting > 0 ? [plural(waiting, "needs you", "need you")] : []),
  ].join(" · ")
}

export const projectCard = (g: ProjectGroup, home: string): ProjectCard => {
  const running = g.sessions.filter((s) => note[shownStatus(s)] === "working").length
  const waiting = g.sessions.filter((s) => note[shownStatus(s)] === "needs you").length

  const active = g.sessions.flatMap((s) => (s.session.activeAt === null ? [] : [s.session.activeAt]))

  return {
    places: g.members.map((m) => ({
      machine: m.label ?? "This computer",
      iconMachine: m.machine === undefined ? m.environmentId : m.machine,
      folder: tailFolder(m.label === null ? shortPath(m.project.project.directory, home) : m.project.project.directory),
    })),
    agents: agentsText(
      g.sessions.length,
      running,
      waiting,
      g.sessions.some((s) => s.away),
    ),
    status: STATUS_LABEL[projectStatus(g.sessions, 0)],
    lastActive: active.length === 0 ? null : Math.max(...active),
  }
}
