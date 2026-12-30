import { useLive } from "@vibest/app-api/context"
import { useUnsent } from "@vibest/app-api/draft"
import { type AttentionRead, type OpenAsk, useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import type { Session } from "@vibest/schema/session"
import { sessionKey, type VibestSession, type WatchedState } from "@vibest/state/vibest-model"
import { createContext, createElement, type ReactNode, useContext, useMemo } from "react"

import { DRAFTS } from "./chat/drafts.ts"
import { useEndedSessions } from "./ended.ts"
import { askKey, type Home, homeOf, lineOf } from "./home.ts"

interface HomeView {
  readonly state: WatchedState
  readonly home: Home
  readonly open: readonly OpenAsk[]
  readonly askers: ReadonlyMap<string, Session.Info>
  readonly unread: readonly string[]
  readonly attentionReads: ReadonlyMap<string, AttentionRead>
  readonly loading: boolean
}

const HomeContext = createContext<HomeView | null>(null)

export function HomeProvider({ children }: { children: ReactNode }) {
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open, unread, reads } = useOpenAttention()
  const attentionReads = useMemo(() => new Map(reads.map((read) => [read.environmentId, read] as const)), [reads])

  const unsent = useUnsent(
    state.sessions.map(({ session }) => session.sessionId),
    DRAFTS,
  )

  const home = useMemo(() => homeOf(state, groups, open, unsent), [state, groups, open, unsent])

  const listed = useMemo(() => new Set(state.sessions.map((each) => sessionKey(each.session))), [state.sessions])

  const askEnvironments = useMemo(
    () => [
      ...new Set(
        open.flatMap(({ ask }) => (ask.sessionId !== null && !listed.has(askKey(ask)) ? [ask.environmentId] : [])),
      ),
    ],
    [listed, open],
  )

  const { sessions: ended } = useEndedSessions(askEnvironments, state)

  const askers = useMemo(
    () =>
      new Map(
        ended.flatMap((session) =>
          session.state !== "running" && session.state !== "archived" ? [[sessionKey(session), session] as const] : [],
        ),
      ),
    [ended],
  )

  const loading = state.environments.some(
    ({ environmentId, status }) =>
      status === "connecting" || (status === "connected" && unread.includes(environmentId)),
  )

  const view = useMemo(
    () => ({ state, home, open, askers, unread, attentionReads, loading }),
    [askers, attentionReads, state, home, open, unread, loading],
  )

  return createElement(HomeContext, { value: view }, children)
}

export const useHome = (): HomeView => {
  const view = useContext(HomeContext)

  if (view === null) throw new Error("useHome outside HomeProvider")

  return view
}

export const useLineText = () => {
  const { state, open } = useHome()
  const asks = new Map(open.map(({ ask }) => [askKey(ask), ask]))
  const said = new Map(state.replies.map((each) => [sessionKey(each), each.reply.reply]))

  return (session: VibestSession): string => {
    const key = sessionKey(session.session)

    return lineOf(session, asks.get(key), said.get(key))
  }
}
