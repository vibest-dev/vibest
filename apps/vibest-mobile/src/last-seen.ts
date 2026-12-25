import { dehydrate, hydrate, type QueryClient } from "@tanstack/react-query"
import type { LastSeen } from "@vibest/app-api/fleet"

import { readStored, writeStored } from "./storage"

const NAME = "last-seen-1"

export const readLastSeen = (queryClient: QueryClient): LastSeen => {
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

export const writeLastSeen = (queryClient: QueryClient, computers: LastSeen): void =>
  writeStored(NAME, JSON.stringify({ computers, queries: dehydrate(queryClient) }))
