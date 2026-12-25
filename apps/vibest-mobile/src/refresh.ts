import { useQueryClient } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { useCallback } from "react"

import { useComputers } from "./computers.ts"

export const useRefresh = (): (() => Promise<void>) => {
  const queryClient = useQueryClient()
  const { live } = useApp()
  const { wake } = useComputers()

  return useCallback(() => {
    const answering = new Set<unknown>(
      live.getSnapshot().environments.flatMap((each) => (each.status === "connected" ? [each.environmentId] : [])),
    )

    wake()

    return queryClient.invalidateQueries({ predicate: ({ queryKey }) => answering.has(queryKey[1]) })
  }, [live, queryClient, wake])
}
