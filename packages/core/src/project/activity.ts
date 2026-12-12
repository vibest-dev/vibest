import type { Runtime } from "@vibest/plugin/builtin"
import type { AgentStatus } from "@vibest/schema/session"

export const unseenTurn = (status: AgentStatus, seen: Runtime.Seen | undefined): AgentStatus =>
  status === "idle" && seen !== undefined && seen.seenTurn !== null && seen.finishedTurns > seen.seenTurn
    ? "unseen_turn"
    : status

export const raisesSeen = (now: Runtime.Seen, finished: number) =>
  Number.isInteger(finished) &&
  finished >= 0 &&
  finished <= now.finishedTurns &&
  (now.seenTurn === null || finished > now.seenTurn)
