import { useQueryClient } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"

import { useComputers } from "./computers.ts"

type Part = "lists" | "attention" | "issues" | "issue" | "automations" | "ended"

export const useRefresh = (...parts: readonly Part[]): (() => Promise<void>) => {
  const queryClient = useQueryClient()
  const { live } = useApp()
  const { wake, readLists } = useComputers()

  return async () => {
    const wanted = new Set<unknown>(parts)

    const answering = new Set<unknown>(
      live.getSnapshot().environments.flatMap((each) => (each.status === "connected" ? [each.environmentId] : [])),
    )

    wake()

    await Promise.all([
      wanted.has("lists") ? readLists() : undefined,
      queryClient.invalidateQueries({
        predicate: ({ queryKey: [part, where] }) => wanted.has(part) && answering.has(where),
      }),
    ])
  }
}
