import { useLive } from "@vibest/app-api/context"
import { type OpenAsk, useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import { sessionKey, type VibestSession, type WatchedState } from "@vibest/state/vibest-model"
import { createContext, createElement, type ReactNode, useContext, useMemo } from "react"

import { askKey, type Home, homeOf, lineOf } from "./home.ts"

interface HomeView {
  readonly state: WatchedState
  readonly home: Home
  readonly open: readonly OpenAsk[]
  readonly loading: boolean
}

const HomeContext = createContext<HomeView | null>(null)

export function HomeProvider({ children }: { children: ReactNode }) {
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open, unread } = useOpenAttention()
  const home = useMemo(() => homeOf(state, groups, open), [state, groups, open])

  const loading = state.environments.some(
    ({ environmentId, status }) =>
      status === "connecting" || (status === "connected" && unread.includes(environmentId)),
  )

  const view = useMemo(() => ({ state, home, open, loading }), [state, home, open, loading])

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
