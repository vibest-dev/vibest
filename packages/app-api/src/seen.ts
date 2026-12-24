import type { VibestSession } from "@vibest/state/vibest-model"
import { useEffect } from "react"

import { useApp } from "./context.ts"

export const useMarkSeen = (session: VibestSession["session"] | undefined, looking: boolean): void => {
  const { api } = useApp()
  const sessionId = session?.sessionId
  const environmentId = session?.environmentId
  const unseen = session?.needs === "look"

  useEffect(() => {
    if (looking && unseen && sessionId !== undefined && environmentId !== undefined)
      void api.markSeen({ sessionId, environmentId }).catch(() => undefined)
  }, [api, looking, unseen, sessionId, environmentId])
}
