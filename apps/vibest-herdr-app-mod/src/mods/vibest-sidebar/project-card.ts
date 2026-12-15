import type { AgentStatus } from "@vibest/schema/session"

import { shortFolder } from "../../shared/pane-name.ts"
import type { ProjectGroup } from "../../shared/project-groups.ts"
import { runningInHc, shownStatus } from "../../shared/vibest-model.ts"

export interface CardPlace {
  readonly machine: string
  readonly folder: string
}

export interface ProjectCard {
  readonly places: readonly CardPlace[]
  readonly agents: string
  readonly lastActive: number | null
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const note: Record<AgentStatus, "working" | "needs you" | null> = {
  idle: null,
  working: "working",
  blocked: "needs you",
  done: null,
  error: "needs you",
  unknown: null,
}

export const projectCard = (g: ProjectGroup, home: string): ProjectCard => {
  const running = g.sessions.filter(runningInHc)
  const waiting = running.filter((s) => note[shownStatus(s)] === "needs you").length
  const working = running.filter((s) => note[shownStatus(s)] === "working").length

  const agents =
    running.length === 0
      ? "No agent running"
      : [
          plural(running.length, "agent running", "agents running"),
          ...(working > 0 ? [`${working} working`] : []),
          ...(waiting > 0 ? [plural(waiting, "needs you", "need you")] : []),
        ].join(" · ")

  const active = g.sessions.flatMap((s) => (s.session.activeAt === null ? [] : [s.session.activeAt]))

  return {
    places: g.members.map((m) => ({
      machine: m.label ?? "This computer",
      folder: m.label === null ? shortFolder(m.project.project.directory, home) : m.project.project.directory,
    })),
    agents,
    lastActive: active.length === 0 ? null : Math.max(...active),
  }
}
