import { useQueries } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { useUnsent } from "@vibest/app-api/draft"
import { type OpenAsk, useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import { endedKey } from "@vibest/app-api/queries"
import type { Session } from "@vibest/schema/session"
import { isDisconnected, sessionKey, type VibestSession, type WatchedState } from "@vibest/state/vibest-model"
import { createContext, createElement, type ReactNode, useContext, useEffect, useMemo } from "react"

import { DRAFTS } from "./chat/drafts.ts"
import { rememberModel } from "./chat/models.ts"
import { askKey, type Home, homeOf, lineOf } from "./home.ts"

interface HomeView {
  readonly state: WatchedState
  readonly home: Home
  readonly open: readonly OpenAsk[]
  readonly askers: ReadonlyMap<string, Session.Info>
  readonly loading: boolean
}

const HomeContext = createContext<HomeView | null>(null)

export function HomeProvider({ children }: { children: ReactNode }) {
  const { api } = useApp()
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open, unread } = useOpenAttention()

  useEffect(() => {
    for (const { session } of state.sessions) rememberModel(sessionKey(session), session)
  }, [state.sessions])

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

  const ended = useQueries({
    queries: askEnvironments.map((environmentId) => ({
      queryKey: endedKey(environmentId),
      queryFn: () => api.ended(environmentId),
      enabled: !isDisconnected(state, environmentId),
    })),
    combine: (results) =>
      results.flatMap((each) =>
        (each.data ?? []).filter((session) => session.state !== "running" && session.state !== "archived"),
      ),
  })

  const askers = useMemo(() => new Map(ended.map((session) => [sessionKey(session), session])), [ended])

  const loading = state.environments.some(
    ({ environmentId, status }) =>
      status === "connecting" || (status === "connected" && unread.includes(environmentId)),
  )

  const view = useMemo(() => ({ state, home, open, askers, loading }), [askers, state, home, open, loading])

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
