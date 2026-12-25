import { useLive } from "@vibest/app-api/context"
import { useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import { sessionKey, type VibestSession } from "@vibest/state/vibest-model"
import { useMemo } from "react"

import { askKey, homeOf, lineOf } from "./home.ts"

export const useHome = () => {
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open, loading } = useOpenAttention()
  const home = useMemo(() => homeOf(state, groups, open), [state, groups, open])

  return { state, home, open, loading }
}

export const useLineText = () => {
  const replies = useLive((state) => state.replies)
  const { open } = useOpenAttention()
  const asks = new Map(open.map(({ ask }) => [askKey(ask), ask]))
  const said = new Map(replies.map((each) => [sessionKey(each), each.reply.reply]))

  return (session: VibestSession): string => {
    const key = sessionKey(session.session)

    return lineOf(session, asks.get(key), said.get(key))
  }
}
