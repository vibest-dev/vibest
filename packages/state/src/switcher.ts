import type { AgentStatus } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"

import type { ProjectGroup } from "./project-groups.ts"
import { sessionKey, type SessionReply, shownStatus } from "./vibest-model.ts"

export interface SwitcherCard {
  readonly kind: "Project" | "Space"
  readonly key: string
  readonly label: string
  readonly machine: string
  readonly working: number
  readonly blocked: number
  readonly idle: number
  readonly latest: string | null
  readonly reply: string | null
}

const REPLY_LINES = 3

export interface SwitcherSpace {
  readonly id: string
  readonly name: string
  readonly machine: string | null
  readonly branch: string | null
  readonly tabs: readonly { readonly status: string | null }[]
}

const HERE = "This computer"

export const switchOrder = <T extends { readonly key: string }>(
  items: readonly T[],
  recent: readonly string[],
): T[] => {
  const byKey = new Map(items.map((item) => [item.key, item]))

  const used = recent.flatMap((key): T[] => {
    const item = byKey.get(key)

    return item ? [item] : []
  })

  return [...new Set([...used, ...items])]
}

export const firstPick = (keys: readonly string[], current: string | null, back: boolean): number => {
  if (keys.length < 2) return 0

  if (back) return keys.length - 1

  return Math.max(
    0,
    keys.findIndex((key) => key !== current),
  )
}

export const stepPick = (pick: number, count: number, by: number): number =>
  count === 0 ? 0 : (((pick + by) % count) + count) % count

const firstLines = (text: string): string => {
  const { shown, more } = Text.cap(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== ""),
    REPLY_LINES,
  )

  return `${shown.join("\n")}${more > 0 ? Text.MARK : ""}`
}

const lastReply = (group: ProjectGroup, replies: readonly SessionReply[]): string | null => {
  const ids = new Set(group.sessions.map((s) => sessionKey(s.session)))

  const newest = replies
    .filter((r) => ids.has(sessionKey(r)))
    .reduce<SessionReply | null>((best, r) => (best === null || r.reply.created > best.reply.created ? r : best), null)

  return newest === null ? null : firstLines(newest.reply.reply)
}

const BUCKET = {
  idle: "idle",
  working: "working",
  blocked: "blocked",
  done: "idle",
  error: "blocked",
  unknown: "none",
} as const satisfies Record<AgentStatus, "working" | "blocked" | "idle" | "none">

const count = (group: ProjectGroup, bucket: "working" | "blocked" | "idle"): number =>
  group.sessions.filter((s) => BUCKET[shownStatus(s)] === bucket).length

export const switcherCard = (group: ProjectGroup, replies: readonly SessionReply[]): SwitcherCard => {
  const machine = [...new Set(group.members.map((m) => m.label ?? HERE))].join(", ")

  return {
    kind: "Project",
    key: group.key,
    label: group.label.replace(` · ${machine}`, ""),
    machine,
    working: count(group, "working"),
    blocked: count(group, "blocked"),
    idle: count(group, "idle"),
    latest: group.sessions[0]?.session.title ?? null,
    reply: lastReply(group, replies),
  }
}

const tabs = (space: SwitcherSpace, statuses: readonly string[]): number =>
  space.tabs.filter((tab) => tab.status !== null && statuses.includes(tab.status)).length

export const spaceCard = (space: SwitcherSpace): SwitcherCard => ({
  kind: "Space",
  key: space.id,
  label: space.name,
  machine: space.machine ?? HERE,
  working: tabs(space, ["working"]),
  blocked: tabs(space, ["blocked"]),
  idle: tabs(space, ["idle", "done"]),
  latest: space.branch,
  reply: null,
})

export const switcherCards = (
  groups: readonly ProjectGroup[],
  spaces: readonly SwitcherSpace[],
  recent: readonly string[],
  replies: readonly SessionReply[],
): SwitcherCard[] => switchOrder([...groups.map((g) => switcherCard(g, replies)), ...spaces.map(spaceCard)], recent)

export const releaseAction = (
  control: boolean,
  windowActive: boolean,
  seenActive: boolean,
  leftWindow: boolean,
): "commit" | "dismiss" | "hold" => {
  if (leftWindow || (seenActive && !windowActive)) return "dismiss"

  if (windowActive && !control) return "commit"

  return "hold"
}
