import { PageCursor } from "@vibest/protocol/page"
import { SessionInfo } from "@vibest/protocol/schemas"
import { Automation } from "@vibest/schema/automation"
import { Schema } from "effect"

const SessionPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: SessionInfo.fields.id,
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

export interface ListedLive {
  readonly id: string
  readonly status: string
  readonly executionState: string
}

export interface SessionRow {
  readonly id: string
  readonly parentId: string | null
  readonly agent: string
  readonly executionState: string
}

export interface TeamMember {
  readonly id: string
  readonly status: string
  readonly executionState: string
  readonly parentId: string | null
  readonly agent: string
}

const TERMINAL_EXECUTION = ["completed", "failed", "interrupted", "lost", "not_started"]

export const memberSettled = (member: Pick<TeamMember, "status" | "executionState">): boolean =>
  TERMINAL_EXECUTION.includes(member.executionState) && member.status !== "working" && member.status !== "blocked"

export const parseSessionRows = (text: string): ReadonlyArray<SessionRow> => {
  const rows: Array<SessionRow> = []

  for (const line of text.split("\n")) {
    if (line === "") continue
    const [id, parent, agent, executionState] = line.split("|")

    if (id === undefined || agent === undefined || executionState === undefined) continue
    rows.push({
      id,
      parentId: parent === "" || parent === undefined ? null : parent,
      agent,
      executionState,
    })
  }

  return rows
}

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

export const membersFrom = (
  live: ReadonlyArray<ListedLive>,
  rows: ReadonlyArray<SessionRow>,
): ReadonlyArray<TeamMember> => {
  const liveById = new Map(live.map((row) => [row.id, row]))
  const seen = new Set<string>()
  const members: Array<TeamMember> = []

  for (const row of rows) {
    seen.add(row.id)
    const current = liveById.get(row.id)
    members.push({
      id: row.id,
      parentId: row.parentId,
      agent: row.agent,
      status: current?.status ?? "idle",
      executionState: current?.executionState ?? row.executionState,
    })
  }

  for (const row of live) {
    if (seen.has(row.id)) continue
    members.push({
      id: row.id,
      parentId: null,
      agent: "",
      status: row.status,
      executionState: row.executionState,
    })
  }

  return members
}

export const worldSettled = (members: ReadonlyArray<TeamMember>, entryId: string): boolean => {
  const entry = members.find((member) => member.id === entryId)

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
