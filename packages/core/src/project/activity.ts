import type { Runtime } from "@vibest/plugin/effect"
import type { ProjectStatus } from "@vibest/schema/project"
import type { AgentStatus } from "@vibest/schema/session"

const NEEDS_ATTENTION_FIRST: ReadonlyArray<ProjectStatus> = ["blocked", "done", "working"]

export const unseenDone = (status: AgentStatus, seen: Runtime.Seen | undefined): AgentStatus =>
  status === "idle" && seen !== undefined && seen.seenTurn !== null && seen.finishedTurns > seen.seenTurn
    ? "done"
    : status

export const projectActivity = (statuses: Iterable<AgentStatus>): ProjectStatus => {
  const present = new Set<AgentStatus>(statuses)

  return NEEDS_ATTENTION_FIRST.find((activity) => present.has(activity)) ?? "idle"
}

export const raisesSeen = (now: Runtime.Seen, finished: number) =>
  Number.isInteger(finished) &&
  finished >= 0 &&
  finished <= now.finishedTurns &&
  (now.seenTurn === null || finished > now.seenTurn)
