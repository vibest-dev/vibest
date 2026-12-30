import { defaultShouldDehydrateQuery, dehydrate, hydrate, type QueryClient } from "@tanstack/react-query"
import type { LastSeen } from "@vibest/app-api/fleet"

import { readStored, writeStored } from "./storage"

const NAME = "last-seen-1"

const LISTS = new Set<unknown>(["attention", "issues", "issue", "automations", "ended"])

export const readLastSeen = (queryClient: QueryClient): LastSeen => {
  for (const list of LISTS) queryClient.setQueryDefaults([list], { gcTime: Number.POSITIVE_INFINITY })

  const text = readStored(NAME)

  if (text === null) return {}

  try {
    const saved = JSON.parse(text)

    hydrate(queryClient, saved.queries)

    return saved.computers
  } catch {
    return {}
  }
}

export const writeLastSeen = (queryClient: QueryClient, computers: LastSeen): void => {
  const queries = dehydrate(queryClient, {
    shouldDehydrateQuery: (query) => defaultShouldDehydrateQuery(query) && LISTS.has(query.queryKey[0]),
  })

  writeStored(NAME, JSON.stringify({ computers, queries }))
}
