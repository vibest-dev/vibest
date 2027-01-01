import { cardOf, memberOf } from "@vibest/app-api/project-data"
import type { Session } from "@vibest/schema/session"
import { isAsking, type OpenAsk, type VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { agentInbox, type InboxGroup } from "@vibest/state/project-status"
import {
  environmentPlace,
  failureOf,
  sessionKey,
  shownStatus,
  type VibestEnvironment,
  type VibestSession,
  type WatchedState,
} from "@vibest/state/vibest-model"

import { isAway } from "./computer-state.ts"
import { harnessName } from "./marks.tsx"

export interface AgentLine {
  readonly session: VibestSession
  readonly text: string
  readonly place: string
  readonly helpers: number
  readonly asking?: boolean
}

export interface AwayComputer {
  readonly environment: VibestEnvironment
  readonly asks: readonly OpenAsk[]
  readonly waiting: readonly AgentLine[]
  readonly needsYou: readonly NeedsYouItem[]
  readonly finished: readonly AgentLine[]
  readonly agents: readonly AgentLine[]
}

export type NeedsYouItem =
  | { readonly kind: "ask"; readonly item: OpenAsk }
  | { readonly kind: "agent"; readonly line: AgentLine }

export interface Home {
  readonly all: readonly AgentLine[]
  readonly asks: readonly OpenAsk[]
  readonly needsYou: readonly NeedsYouItem[]
  readonly waiting: readonly AgentLine[]
  readonly working: readonly AgentLine[]
  readonly finished: readonly AgentLine[]
  readonly stoppedFinished: readonly AgentLine[]
  readonly earlier: readonly AgentLine[]
  readonly away: readonly AwayComputer[]
}

export const stoppedFinishedIn = (group: ProjectGroup, home: Home): readonly VibestSession[] =>
  home.stoppedFinished.flatMap(({ session }) =>
    memberOf(group, session.session.projectId, session.session.environmentId) === undefined ? [] : [session],
  )

export const waitingIn = ({ asks, waiting }: Home): number => asks.length + waiting.length

export const needYou = (count: number): string => (count === 1 ? "1 needs you" : `${count} need you`)

const MARKS = /[*`]|^#+\s|^[-*]\s/g

export const firstLine = (text: string | null | undefined): string =>
  (text ?? "")
    .split("\n")
    .map((line) => line.replace(MARKS, "").trim())
    .find((line) => line !== "") ?? ""

export const lineOf = (agent: VibestSession, ask?: VibestAttention, reply?: string): string => {
  const { execution, task, harness } = agent.session
  const status = shownStatus(agent)

  if (ask !== undefined) return ask.summary

  if (isAsking(agent)) return "Waiting for your answer"

  if (status === "error") return firstLine(failureOf(agent.session)) || "Stopped with an error"

  const said = status === "working" ? [task, reply] : [execution?.summary, reply, task]

  return said.map(firstLine).find((line) => line !== "") ?? harnessName(harness)
}

export const askKey = (ask: VibestAttention): string => `${ask.environmentId}:${ask.sessionId}`

export const recent = (a: AgentLine, b: AgentLine): number =>
  (b.session.session.activeAt ?? 0) - (a.session.session.activeAt ?? 0)

export const inboxOfAgent = (agent: VibestSession): InboxGroup => (isAsking(agent) ? "needs-you" : agentInbox(agent))

export const inboxOf = ({ session, helpers }: AgentLine): InboxGroup => {
  const inbox = inboxOfAgent(session)

  return inbox === "idle" && helpers > 0 ? "working" : inbox
}

export const placeIn = (state: WatchedState, group: ProjectGroup, environmentId: string): string => {
  const computer = state.environments.length > 1 ? environmentPlace(state, environmentId).label : null

  return computer === null ? group.label : `${group.label} · ${computer}`
}

export const endedLine = (state: WatchedState, group: ProjectGroup, info: Session.Info, reply?: string): AgentLine => {
  const { session } = cardOf(info, info.environmentId === state.localEnvironmentId, [])

  return {
    session,
    text: lineOf(session, undefined, reply),
    place: placeIn(state, group, info.environmentId),
    helpers: 0,
  }
}

export const homeOf = (
  state: WatchedState,
  groups: readonly ProjectGroup[],
  open: readonly OpenAsk[],
  unsent: ReadonlySet<string>,
  ended: readonly Session.Info[] = [],
): Home => {
  const listed = new Map(state.sessions.map((each) => [sessionKey(each.session), each]))
  const newest = [...open].sort((a, b) => b.ask.updatedAt - a.ask.updatedAt)
  const asks = new Map<string, VibestAttention>()

  for (const { ask } of newest) {
    const key = askKey(ask)

    if (!asks.has(key)) asks.set(key, ask)
  }

  const replies = new Map(state.replies.map((each) => [sessionKey(each), each.reply.reply]))
  const away = state.environments.filter(isAway)
  const awayIds = new Set(away.map(({ environmentId }) => environmentId))

  const parentOf = ({ session }: VibestSession): VibestSession | undefined =>
    session.parentSessionId === null
      ? undefined
      : listed.get(sessionKey({ environmentId: session.environmentId, sessionId: session.parentSessionId }))

  const helpers = new Map<string, number>()

  for (const each of state.sessions) {
    if (inboxOfAgent(each) !== "working") continue

    for (let parent = parentOf(each); parent !== undefined; parent = parentOf(parent)) {
      const key = sessionKey(parent.session)

      helpers.set(key, (helpers.get(key) ?? 0) + 1)
    }
  }

  const lines = groups.flatMap((group) =>
    group.sessions.map((session): AgentLine => {
      const key = sessionKey(session.session)

      return {
        session,
        text: lineOf(session, asks.get(key), replies.get(key)),
        place: placeIn(state, group, session.session.environmentId),
        helpers: helpers.get(key) ?? 0,
        asking: asks.has(key),
      }
    }),
  )

  const isUnsent = ({ session }: AgentLine): boolean => unsent.has(session.session.sessionId)
  const isShown = (line: AgentLine): boolean => parentOf(line.session) === undefined || isUnsent(line)
  const unsentFirst = (a: AgentLine, b: AgentLine): number => Number(isUnsent(b)) - Number(isUnsent(a)) || recent(a, b)
  const asking = ({ session }: AgentLine): boolean => asks.has(sessionKey(session.session))

  const seen = new Set(listed.keys())

  const stoppedFinished = ended.flatMap((info): readonly AgentLine[] => {
    const key = sessionKey(info)

    if (info.state !== "stopped" || info.needs !== "look" || seen.has(key) || asks.has(key)) return []

    seen.add(key)

    const group = groups.find((each) => memberOf(each, info.projectId, info.environmentId) !== undefined)

    if (group === undefined) return []

    const line = endedLine(state, group, info, replies.get(key))

    return isShown(line) && inboxOf(line) === "done" ? [line] : []
  })

  const all = [...lines].sort(recent)
  const byKey = new Map(all.map((line) => [sessionKey(line.session.session), line]))
  const waiting = all.filter((line) => inboxOf(line) === "needs-you" && !asking(line))
  const here = all.filter(({ session }) => !awayIds.has(session.session.environmentId))
  const shown = here.filter(isShown)

  const needsYouOf = (scopeAsks: readonly OpenAsk[], scopeWaiting: readonly AgentLine[]): readonly NeedsYouItem[] => {
    const items: NeedsYouItem[] = []

    for (const item of scopeAsks) {
      const key = askKey(item.ask)
      const line = byKey.get(key)

      if (line !== undefined) {
        if (asks.get(key) !== item.ask) continue
        items.push({ kind: "agent", line })
      } else {
        items.push({ kind: "ask", item })
      }
    }

    for (const line of scopeWaiting) items.push({ kind: "agent", line })

    return items
  }

  const quiet = (inbox: InboxGroup): readonly AgentLine[] =>
    shown.filter((line) => !asking(line) && inboxOf(line) === inbox)

  const liveAsks = newest.filter(({ ask }) => !awayIds.has(ask.environmentId))
  const liveWaiting = waiting.filter(({ session }) => !awayIds.has(session.session.environmentId))
  const needsYou = needsYouOf(liveAsks, liveWaiting)
  const liveStopped = stoppedFinished.filter(({ session }) => !awayIds.has(session.session.environmentId))

  return {
    all,
    asks: newest,
    needsYou,
    waiting,
    working: quiet("working"),
    finished: [...quiet("done"), ...liveStopped].sort(recent),
    stoppedFinished,
    earlier: [...quiet("idle")].sort(unsentFirst),
    away: away.map((environment) => {
      const envLines = all.filter(({ session }) => session.session.environmentId === environment.environmentId)
      const envAsks = newest.filter(({ ask }) => ask.environmentId === environment.environmentId)
      const envWaiting = waiting.filter(({ session }) => session.session.environmentId === environment.environmentId)
      const envShown = envLines.filter(isShown)

      const envStopped = stoppedFinished.filter(
        ({ session }) => session.session.environmentId === environment.environmentId,
      )

      return {
        environment,
        asks: envAsks,
        waiting: envWaiting,
        needsYou: needsYouOf(envAsks, envWaiting),
        finished: [...envShown.filter((line) => !asking(line) && inboxOf(line) === "done"), ...envStopped].sort(recent),
        agents: envShown
          .filter((line) => !asking(line) && inboxOf(line) !== "needs-you" && inboxOf(line) !== "done")
          .sort(unsentFirst),
      }
    }),
  }
}
