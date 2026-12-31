import { type UseQueryResult, useQueries } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { memberOf } from "@vibest/app-api/project-data"
import { endedKey } from "@vibest/app-api/queries"
import type { Session } from "@vibest/schema/session"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { isDisconnected, sessionKey, type WatchedState } from "@vibest/state/vibest-model"

import { type AgentLine, endedLine, recent } from "./home.ts"

const combineEnded = (results: readonly UseQueryResult<readonly Session.Info[]>[]) => ({
  loading: results.some((each) => each.isLoading),
  missing: results.some((each) => each.data === undefined),
  sessions: results.flatMap((each) => each.data ?? []),
})

export const useEndedSessions = (environments: readonly string[], state: WatchedState) => {
  const { api } = useApp()

  return useQueries({
    queries: environments.map((environmentId) => ({
      queryKey: endedKey(environmentId),
      queryFn: () => api.ended(environmentId),
      enabled: !isDisconnected(state, environmentId),
    })),
    combine: combineEnded,
  })
}

export const useEnded = (groups: readonly ProjectGroup[], exclude: readonly AgentLine[] = []) => {
  const state = useLive((each) => each)
  const computers = [...new Set(groups.flatMap(({ members }) => members.map(({ environmentId }) => environmentId)))]
  const { loading, missing, sessions } = useEndedSessions(computers, state)

  const listed = new Set([
    ...state.sessions.map((each) => sessionKey(each.session)),
    ...exclude.map(({ session }) => sessionKey(session.session)),
  ])

  const lines = sessions
    .flatMap((info): readonly AgentLine[] => {
      const group = groups.find((each) => memberOf(each, info.projectId, info.environmentId) !== undefined)

      if (group === undefined || listed.has(sessionKey(info))) return []

      return [endedLine(state, group, info)]
    })
    .sort(recent)

  return { loading, missing, lines }
}
