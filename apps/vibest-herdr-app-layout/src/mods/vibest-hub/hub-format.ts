import type { Automation } from "@vibest/schema/automation"
import type { VibestAttention } from "@vibest/state/project-focus"
import { mainSession, type ProjectGroup } from "@vibest/state/project-groups"
import {
  type IssueUpdate,
  relativeTime,
  sameSession,
  type SessionRef,
  type SessionReply,
} from "@vibest/state/vibest-model"
import cronstrue from "cronstrue"

import { sessionName } from "../../shared/control-name.ts"
import type { HubAutomation } from "../../shared/hub-data.ts"
import type { SessionOrStart } from "../../shared/project-page.ts"

const UNITS = new Map([
  ["ms", "millisecond"],
  ["s", "second"],
  ["m", "minute"],
  ["h", "hour"],
  ["d", "day"],
])

export const durationText = (every: string): string => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)\s*$/i.exec(every)
  const unit = match ? UNITS.get(match[2]!.toLowerCase()) : undefined

  if (!match || unit === undefined) return every.trim()

  return `${match[1]} ${unit}${match[1] === "1" ? "" : "s"}`
}

const DAILY_TIMES = /^At [\d:, and]+$/

const cronLabel = (cron: string): string => {
  try {
    const text = cronstrue.toString(cron, { use24HourTimeFormat: true })

    return DAILY_TIMES.test(text) ? `${text}, every day` : text
  } catch {
    return `Cron ${cron}`
  }
}

const OFFSET = /\d(?:z|[+-]\d{2}:?\d{2})$/i

const two = (value: number): string => String(value).padStart(2, "0")

const localTime = (at: number): string => {
  const d = new Date(at)

  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

export const triggerWithZone = ({ trigger, timeZone }: HubAutomation): string =>
  trigger.type === "at" && OFFSET.test(trigger.at) ? triggerLabel(trigger) : `${triggerLabel(trigger)} · ${timeZone}`

export const triggerLabel = (trigger: typeof Automation.Trigger.Encoded): string => {
  if (trigger.type === "every") return `Every ${durationText(trigger.every)}`

  if (trigger.type === "cron") return cronLabel(trigger.cron)

  if (trigger.type === "at")
    return `Once, ${OFFSET.test(trigger.at) ? localTime(Date.parse(trigger.at)) : trigger.at.replace("T", " ")}`

  return `On ${trigger.server} ${trigger.event}`
}

export const STATUS_TEXT = new Map<HubAutomation["status"], string>([
  ["active", "Active"],
  ["paused", "Paused"],
  ["done", "Done"],
])

export const ago = (at: number, now: number): string => {
  const text = relativeTime(at, now)

  return text === "now" ? text : `${text} ago`
}

export const nextRun = (automation: HubAutomation, now: number): string => {
  const at = automation.retryAt ?? automation.nextDueAt

  if (automation.status !== "active" || at === undefined) return "—"

  if (at <= now) return "now"

  const left = relativeTime(now, at)

  return left === "now" ? "in <1m" : `in ${left}`
}

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()

interface Placed {
  readonly environmentId: string
  readonly projectId: string
}

export interface ProjectSection<T extends Placed> {
  readonly key: string
  readonly group: ProjectGroup | null
  readonly items: readonly T[]
}

export type AttentionGroup = ProjectSection<VibestAttention>

const placeKey = (environmentId: string, projectId: string): string => `${environmentId}:${projectId}`

export const projectFinder = (groups: readonly ProjectGroup[]) => {
  const groupOf = new Map(
    groups.flatMap((g) => g.members.map((m) => [placeKey(m.environmentId, m.project.project.projectId), g] as const)),
  )

  return (item: Placed): ProjectGroup | null => groupOf.get(placeKey(item.environmentId, item.projectId)) ?? null
}

export const groupByProject = <T extends Placed>(
  items: readonly T[],
  groups: readonly ProjectGroup[],
): ProjectSection<T>[] => {
  const projectOf = projectFinder(groups)

  const byKey = new Map<string, { group: ProjectGroup | null; items: T[] }>()

  for (const item of items) {
    const group = projectOf(item)
    const key = group?.key ?? placeKey(item.environmentId, item.projectId)
    const found = byKey.get(key)

    if (found) found.items.push(item)
    else byKey.set(key, { group, items: [item] })
  }

  return [...byKey].map(([key, value]) => ({ key, ...value }))
}

export const attentionTarget = (
  group: ProjectGroup,
  item: Placed & { readonly sessionId: string | null },
): SessionOrStart => {
  const here = group.sessions.filter(
    (s) =>
      s.session.environmentId === item.environmentId && s.session.projectId === item.projectId && s.address !== null,
  )

  const session =
    item.sessionId === null
      ? mainSession(group.tops.filter((s) => here.includes(s)))
      : (here.find((s) => s.session.sessionId === item.sessionId) ?? null)

  return { session, environmentId: item.environmentId, fresh: true }
}

export const chosenAttention = (keys: readonly string[], selected: string | null): string | null =>
  selected !== null && keys.includes(selected) ? selected : (keys[0] ?? null)

export const lastReplyId = (replies: readonly SessionReply[], ref: SessionRef): string | null => {
  const mine = replies.filter((r) => sameSession(r, ref))

  return mine.length === 0 ? null : mine[mine.length - 1]!.reply.id
}

export const issueUpdate = (updates: readonly IssueUpdate[], item: VibestAttention): IssueUpdate | null =>
  updates.find((u) => u.environmentId === item.environmentId && u.issueId === item.issueId) ?? null

const isOver = ({ status, trigger, nextDueAt }: HubAutomation, now: number): boolean =>
  status === "done" || (status === "paused" && trigger.type === "at" && (nextDueAt ?? 0) <= now)

const latest = (automation: HubAutomation): number => automation.lastRunAt ?? automation.updatedAt

const due = ({ retryAt, nextDueAt }: HubAutomation): number => retryAt ?? nextDueAt ?? Number.MAX_SAFE_INTEGER

export interface AutomationSection {
  readonly title: string
  readonly shown: number
  readonly items: readonly HubAutomation[]
}

export const automationSections = (automations: readonly HubAutomation[], now: number): AutomationSection[] => {
  const over = automations.filter((a) => isOver(a, now))
  const paused = automations.filter((a) => a.status === "paused" && !isOver(a, now))

  return [
    {
      title: "Active",
      shown: Number.MAX_SAFE_INTEGER,
      items: automations.filter((a) => a.status === "active").sort((a, b) => due(a) - due(b)),
    },
    { title: "Paused", shown: 5, items: paused.sort((a, b) => b.updatedAt - a.updatedAt) },
    { title: "Finished", shown: 0, items: over.sort((a, b) => latest(b) - latest(a)) },
  ].filter((section) => section.items.length > 0)
}

export const hasFailed = (automation: HubAutomation, now: number): boolean =>
  automation.lastOutcome === "failed" && !isOver(automation, now)

export const automationNow = (automation: HubAutomation, now: number): string => {
  if (hasFailed(automation, now)) return "Last run failed"

  if (automation.status === "active")
    return automation.trigger.type === "event" ? "Waiting for the event" : `Next run ${nextRun(automation, now)}`

  return automation.lastRunAt === undefined ? "Never ran" : `Ran ${ago(automation.lastRunAt, now)}`
}

const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`

export const runCounts = ({ runCount, failures }: HubAutomation): string => {
  const successful = counted(runCount, "successful run")

  return failures === 0 ? successful : `${successful} · ${counted(failures, "failure")} in a row`
}

export interface Creator {
  readonly name: string
  readonly opens: SessionOrStart | null
}

export const creatorOf = (automation: HubAutomation, group: ProjectGroup | null): Creator | null => {
  if (automation.actor.type !== "session") return null

  const { sessionId } = automation.actor
  const ref = { environmentId: automation.environmentId, sessionId }
  const known = group?.sessions.find((s) => sameSession(s.session, ref))
  const target = group === null ? null : attentionTarget(group, { ...automation, sessionId })

  return { name: known ? sessionName(known.session) : sessionId, opens: target?.session ? target : null }
}

const destination = ({ target }: HubAutomation, creator: Creator | null): string | null => {
  if (target?.type === "run") return `starts a new ${target.agent} session each time`

  if (target?.type === "send") return `sends to session ${target.sessionId}`

  return creator === null ? null : `sends to ${creator.name}, the session that created it`
}

export const targetText = (automation: HubAutomation, creator: Creator | null): string | null => {
  if (automation.invalidTarget !== undefined) return `Can't send: ${automation.invalidTarget}`

  const where = destination(automation, creator)

  if (automation.action.type === "code")
    return where === null
      ? "Only when the code returns send, to the target the code names"
      : `Only when the code returns send: ${where}. The code may name another target.`

  return where === null ? null : where[0]!.toUpperCase() + where.slice(1)
}

export const fenced = (text: string, language = ""): string => {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = "`".repeat(Math.max(3, longest + 1))

  return `${fence}${language}\n${text}\n${fence}`
}
