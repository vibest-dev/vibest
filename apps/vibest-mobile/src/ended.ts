import { useQueries } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { cardOf, memberOf, useGroups } from "@vibest/app-api/project-data"
import { endedKey } from "@vibest/app-api/queries"
import { isDisconnected, sessionKey } from "@vibest/state/vibest-model"
import { useMemo } from "react"

import { type AgentLine, lineOf, placeIn, recent } from "./home.ts"
import { useHome } from "./use-home.ts"

interface EndedPlace {
  readonly environmentId: string
  readonly projectId?: string
}

export const useEnded = (places: readonly EndedPlace[]) => {
  const { api } = useApp()
  const { state } = useHome()
  const groups = useGroups()

  const { loading, sessions } = useQueries({
    queries: places.map(({ environmentId, projectId }) => ({
      queryKey: endedKey(environmentId, projectId),
      queryFn: () => api.ended(environmentId, projectId),
      enabled: !isDisconnected(state, environmentId),
    })),
    combine: (results) => ({
      loading: results.some((each) => each.isLoading),
      sessions: results.flatMap((each) => each.data ?? []),
    }),
  })

  const lines = useMemo(() => {
    const listed = new Set(state.sessions.map((each) => sessionKey(each.session)))
    const ended = new Map(sessions.map((session) => [sessionKey(session), session]))

    return [...ended]
      .flatMap(([key, info]): readonly AgentLine[] => {
        const group = groups.find((each) => memberOf(each, info.projectId, info.environmentId) !== undefined)

        if (group === undefined || listed.has(key)) return []

        const { session } = cardOf(info, info.environmentId === state.localEnvironmentId, [])

        return [{ session, text: lineOf(session), place: placeIn(state, group, info.environmentId), helpers: 0 }]
      })
      .sort(recent)
  }, [groups, sessions, state])

  return { loading, lines }
}
