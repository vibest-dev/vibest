import { agentTree } from "@vibest/state/project-groups"
import { agentInbox, inboxRank } from "@vibest/state/project-status"
import { shownStatus, type VibestSession } from "@vibest/state/vibest-model"

import { count } from "./rows.ts"
import type { Place, Step, Turn } from "./turns.ts"

export const helpersOf = (sessions: readonly VibestSession[], agent: VibestSession): readonly VibestSession[] =>
  agentTree(sessions, agent.session)
    .map(({ session }) => session)
    .sort((a, b) => inboxRank(agentInbox(a)) - inboxRank(agentInbox(b)))

export const isMain = (sessions: readonly VibestSession[], { session, parent }: VibestSession): boolean =>
  !sessions.some((each) => each.session.sessionId === parent && each.session.environmentId === session.environmentId)

export interface HelpersAtWork {
  readonly all: string
  readonly working: string | null
  readonly needs: string | null
}

export const helpersAtWork = (helpers: readonly VibestSession[]): HelpersAtWork | null => {
  const statuses = helpers.map(shownStatus)
  const working = statuses.filter((status) => status === "working").length
  const needs = statuses.filter((status) => status === "blocked" || status === "error").length

  if (working + needs === 0) return null

  return {
    all: count(helpers.length, "helper"),
    working: working === 0 ? null : `${working} working`,
    needs: needs === 0 ? null : count(needs, "needs you", "need you"),
  }
}

export interface OpenTodo {
  readonly place: Place
  readonly words: string
  readonly done: string
}

const isTodos = (step: Step): boolean => step.state === "done" && /^To-dos( · |$)/.test(step.title)

export const openTodo = (turns: readonly Turn[]): OpenTodo | null => {
  const items = turns.flatMap((turn) => turn.items)
  const step = items.filter((item) => item.type === "step" && isTodos(item)).at(-1)

  if (step?.type !== "step") return null

  const later = items.slice(items.indexOf(step))
  const asked = later.filter((item) => item.type === "message" && item.from.type === "person").length
  const [, words, done] = /^To-dos · (.+) · (\d+ of \d+)$/.exec(step.title) ?? []

  return asked > 1 || words === undefined || done === undefined ? null : { place: step.place, words, done }
}

export interface TodoLine {
  readonly state: "done" | "current" | "open" | "canceled"
  readonly text: string
}

const MARKS = new Map<string, TodoLine["state"]>([
  ["✓", "done"],
  ["○", "open"],
  ["✕", "canceled"],
])

export const todoLines = (text: string): readonly TodoLine[] =>
  text.split("\n").flatMap((line) => {
    const [, mark, words] = /^(\S) (.+)$/.exec(line) ?? []

    return mark === undefined || words === undefined ? [] : [{ state: MARKS.get(mark) ?? "current", text: words }]
  })
