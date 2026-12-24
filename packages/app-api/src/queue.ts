import { useQuery } from "@tanstack/react-query"

import type { SessionRequest } from "./api.ts"
import { useApp } from "./context.ts"
import { queueKey } from "./queries.ts"

export const useQueue = (session: SessionRequest) => {
  const { api } = useApp()

  const { data } = useQuery({
    queryKey: queueKey(session.environmentId, session.sessionId),
    queryFn: () => api.queue(session),
  })

  return data ?? []
}
