import { useQueries } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { cardOf, memberOf } from "@vibest/app-api/project-data"
import { endedKey } from "@vibest/app-api/queries"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { isDisconnected, sessionKey } from "@vibest/state/vibest-model"

import { type AgentLine, lineOf, placeIn, recent } from "./home.ts"
import { useHome } from "./use-home.ts"

export const useEnded = (groups: readonly ProjectGroup[]) => {
  const { api } = useApp()
  const { state } = useHome()
  const computers = new Set(groups.flatMap(({ members }) => members.map(({ environmentId }) => environmentId)))

  const { loading, missing, sessions } = useQueries({
    queries: [...computers].map((environmentId) => ({
      queryKey: endedKey(environmentId),
      queryFn: () => api.ended(environmentId),
      enabled: !isDisconnected(state, environmentId),
    })),
    combine: (results) => ({
      loading: results.some((each) => each.isLoading),
      missing: results.some((each) => each.data === undefined),
      sessions: results.flatMap((each) => each.data ?? []),
    }),
  })

  const listed = new Set(state.sessions.map((each) => sessionKey(each.session)))

  const lines = sessions
    .flatMap((info): readonly AgentLine[] => {
      const group = groups.find((each) => memberOf(each, info.projectId, info.environmentId) !== undefined)

      if (group === undefined || listed.has(sessionKey(info))) return []

      const { session } = cardOf(info, info.environmentId === state.localEnvironmentId, [])

      return [{ session, text: lineOf(session), place: placeIn(state, group, info.environmentId), helpers: 0 }]
    })
    .sort(recent)

  return { loading, missing, lines }
}
