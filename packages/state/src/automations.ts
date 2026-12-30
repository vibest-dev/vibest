import type { Automation } from "@vibest/schema/automation"
import cronstrue from "cronstrue"

import { attentionTarget } from "./attention.ts"
import type { ProjectGroup } from "./project-groups.ts"
import type { SessionOrStart } from "./project-page.ts"
import { relativeTime, sameSession, type SessionRef, type VibestSession } from "./vibest-model.ts"

export type HubAutomation = typeof Automation.Info.Encoded & { readonly environmentId: string }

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
  ["done", "Finished"],
])

export const ago = (at: number, now: number): string => {
  const text = relativeTime(at, now)

  return text === "now" ? text : `${text} ago`
}

const timeLeft = (at: number, now: number): string => {
  const minutes = Math.floor((at - now) / 60_000)

  if (minutes < 1) return "<1m"

  const hours = Math.floor(minutes / 60)
  const parts = hours < 24 ? [`${hours}h`, `${minutes % 60}m`] : [`${Math.floor(hours / 24)}d`, `${hours % 24}h`]

  return parts.filter((part) => !part.startsWith("0")).join(" ")
}

export const nextRun = (automation: HubAutomation, now: number): string => {
  const at = automation.retryAt ?? automation.nextDueAt

  if (automation.status !== "active" || at === undefined) return "—"

  return at <= now ? "now" : `in ${timeLeft(at, now)}`
}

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

export const lastRunText = (automation: HubAutomation, now: number): string => {
  if (automation.lastRunAt === undefined) return "Hasn't run yet"

  const when = ago(automation.lastRunAt, now)

  if (automation.lastOutcome === undefined || automation.lastOutcome === "fired") return `Ran ${when}`

  if (automation.lastOutcome === "late") return `Ran ${when} · late`

  return `${when} · ${automation.lastOutcome}`
}

const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`

export const runCounts = ({ runCount, failures }: HubAutomation): string => {
  const successful = counted(runCount, "successful run")

  return failures === 0 ? successful : `${successful} · ${counted(failures, "failure")} in a row`
}

export const ARCHIVED_AGENT = "an archived agent"
export const ANOTHER_AGENT = "another agent"

const unknownAgent = (archived: boolean): string => (archived ? ARCHIVED_AGENT : ANOTHER_AGENT)

export const targetSessionRef = ({ target, actor, environmentId }: HubAutomation): SessionRef | null => {
  if (target?.type === "send") return { environmentId, sessionId: target.sessionId }

  return actor.type === "session" ? { environmentId, sessionId: actor.sessionId } : null
}

export interface Creator {
  readonly name: string
  readonly opens: SessionOrStart | null
}

export const titleOf = ({ title, sessionId }: Pick<VibestSession["session"], "title" | "sessionId">): string =>
  title === sessionId ? "Untitled session" : title

export const runningName = (group: ProjectGroup | null, ref: SessionRef): string | null => {
  const known = group?.sessions.find((s) => sameSession(s.session, ref))

  return known ? titleOf(known.session) : null
}

export const creatorOf = (
  automation: HubAutomation,
  group: ProjectGroup | null,
  nameOf = (ref: SessionRef): string | null => runningName(group, ref),
  archived = false,
): Creator | null => {
  if (automation.actor.type !== "session") return null

  const { sessionId } = automation.actor
  const target = group === null ? null : attentionTarget(group, { ...automation, sessionId })

  return {
    name: nameOf({ environmentId: automation.environmentId, sessionId }) ?? unknownAgent(archived),
    opens: target?.session ? target : null,
  }
}

export const recipientOf = ({ target, environmentId }: HubAutomation): SessionRef | null =>
  target?.type === "send" ? { environmentId, sessionId: target.sessionId } : null

export const sessionToOpen = (
  automation: HubAutomation,
  group: ProjectGroup | null,
  creator?: Creator | null,
): SessionOrStart | null => {
  const recipient = recipientOf(automation)

  if (recipient === null) {
    return creator !== undefined ? (creator?.opens ?? null) : (creatorOf(automation, group)?.opens ?? null)
  }

  if (group === null) return null

  const target = attentionTarget(group, { ...automation, sessionId: recipient.sessionId })

  return target?.session ? target : null
}

const sentTo = ({ action, target, actor }: HubAutomation): string | null => {
  if (action.type === "code") return null

  if (target !== undefined) return target.type === "send" ? target.sessionId : null

  return actor.type === "session" ? actor.sessionId : null
}

export const outputOf = (automation: HubAutomation): string | null => {
  const output = automation.lastOutput

  if (!output || output === `Sent prompt to ${sentTo(automation)}`) return null

  return output
}

const destination = (
  { target }: HubAutomation,
  recipient: string | null,
  creator: Creator | null,
  recipientArchived: boolean,
): string | null => {
  if (target?.type === "run") return `starts a new ${target.agent} session each time`

  if (target?.type === "send") return `sends to ${recipient ?? unknownAgent(recipientArchived)}`

  return creator === null ? null : `sends to ${creator.name}, the session that created it`
}

export const targetText = (
  automation: HubAutomation,
  recipient: string | null,
  creator: Creator | null,
  recipientArchived = false,
): string | null => {
  if (automation.invalidTarget !== undefined) return `Can't send: ${automation.invalidTarget}`

  const where = destination(automation, recipient, creator, recipientArchived)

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
