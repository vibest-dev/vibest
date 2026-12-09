import { PageCursor } from "@vibest/protocol/page"
import { SessionInfo } from "@vibest/protocol/schemas"
import { Automation } from "@vibest/schema/automation"
import { Schema } from "effect"

const SessionPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      sessionId: SessionInfo.fields.sessionId,
      status: SessionInfo.fields.status,
      executionState: SessionInfo.fields.executionState,
      worktree: SessionInfo.fields.worktree,
    }),
  ),
  cursor: PageCursor,
})

export const parseSessionPage = Schema.decodeUnknownSync(Schema.fromJsonString(SessionPage))

const AutomationPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Automation.Info.fields.id,
      action: Automation.Info.fields.action,
      trigger: Automation.Info.fields.trigger,
      status: Automation.Info.fields.status,
      runCount: Automation.Info.fields.runCount,
    }),
  ),
  cursor: PageCursor,
})

export const parseAutomationPage = Schema.decodeUnknownSync(Schema.fromJsonString(AutomationPage))

export interface TeamMember {
  readonly sessionId: string
  readonly status: string
  readonly executionState: string
}

const TERMINAL_EXECUTION = ["completed", "failed", "interrupted", "lost", "not_started"]

export const memberSettled = (member: Pick<TeamMember, "status" | "executionState">): boolean =>
  TERMINAL_EXECUTION.includes(member.executionState) && member.status !== "working" && member.status !== "blocked"

export const parseReviewCounts = (text: string): ReadonlyArray<{ id: string; messages: number }> => {
  const rows: Array<{ id: string; messages: number }> = []

  for (const line of text.split("\n")) {
    if (line === "") continue
    const [id, count] = line.split("|")
    const messages = Number(count)

    if (id === undefined || !Number.isInteger(messages)) continue
    rows.push({ id, messages })
  }

  return rows
}

export const worldSettled = (members: ReadonlyArray<TeamMember>, entryId: string): boolean => {
  const entry = members.find((member) => member.sessionId === entryId)

  return entry !== undefined && members.every(memberSettled)
}

export const storyPassed = (finalState: string, requiredPassed: number, requiredTotal: number): boolean =>
  finalState !== "timeout" && requiredPassed === requiredTotal

export const reReviewAttempts = (
  counts: ReadonlyArray<{ id: string; messages: number }>,
  sessionIds: ReadonlySet<string>,
): number => {
  let extra = 0

  for (const row of counts) {
    if (!sessionIds.has(row.id) || row.messages <= 1) continue
    extra += row.messages - 1
  }

  return extra
}
