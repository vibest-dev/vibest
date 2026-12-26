import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { answersOf } from "@vibest/app-api/step"
import type { Step } from "@vibest/app-api/turns"

import { useChatPlace } from "./context.ts"

const usePartQuery = () => {
  const { api } = useApp()
  const { environmentId, sessionId } = useChatPlace()

  return (partRef: string, version: string) =>
    queryOptions({
      queryKey: ["transcript-part", environmentId, sessionId, partRef, version],
      queryFn: () => api.part(sessionId, environmentId, partRef),
    })
}

export const usePart = (partRef: string, version: string) => useQuery(usePartQuery()(partRef, version))

export const useLoadPart = () => {
  const queryClient = useQueryClient()
  const partQuery = usePartQuery()

  return (partRef: string, version: string) => queryClient.prefetchQuery(partQuery(partRef, version))
}

export const useAnswers = (asked: readonly Step[]): string => {
  const partQuery = usePartQuery()

  return useQueries({
    queries: asked.map(({ ref, state }) => partQuery(ref, state)),
    combine: (parts) => parts.flatMap(({ data }) => (data === undefined ? [] : answersOf(data))).join(", "),
  })
}
