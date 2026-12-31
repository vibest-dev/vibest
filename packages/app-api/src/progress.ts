import { agentTree } from "@vibest/state/project-groups"
import { agentInbox, inboxRank } from "@vibest/state/project-status"
import { shownStatus, type VibestSession } from "@vibest/state/vibest-model"

import { count } from "./rows.ts"
import type { Todo } from "./step-content.ts"
import type { Turn } from "./turns.ts"

export const helpersOf = (sessions: readonly VibestSession[], agent: VibestSession): readonly VibestSession[] =>
  agentTree(sessions, agent.session)
    .map(({ session }) => session)
    .sort((a, b) => inboxRank(agentInbox(a)) - inboxRank(agentInbox(b)))

export const isMain = (sessions: readonly VibestSession[], { session, parent }: VibestSession): boolean =>
  !sessions.some((each) => each.session.sessionId === parent && each.session.environmentId === session.environmentId)

export interface HelpersAtWork {
  readonly total: number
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
    total: helpers.length,
    all: count(helpers.length, "helper"),
    working: working === 0 ? null : `${working} working`,
    needs: needs === 0 ? null : count(needs, "needs you", "need you"),
  }
}

export interface OpenTodo {
  readonly todos: readonly Todo[]
  readonly words: string
  readonly done: string
}

export const openTodo = (turns: readonly Turn[]): OpenTodo | null => {
  const items = turns.flatMap((turn) => turn.items)
  const step = items.filter((item) => item.type === "step" && item.content?.type === "todos").at(-1)

  if (step?.type !== "step" || step.content?.type !== "todos") return null

  const { todos } = step.content
  const later = items.slice(items.indexOf(step))
  const asked = later.filter((item) => item.type === "message" && item.from.type === "person").length
  const current = todos.find(({ state }) => state === "current") ?? todos.find(({ state }) => state === "open")

  return asked > 1 || current === undefined
    ? null
    : { todos, words: current.text, done: `${todos.indexOf(current) + 1} of ${todos.length}` }
}
