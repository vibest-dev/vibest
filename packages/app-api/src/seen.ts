import { isDisconnected, type VibestSession } from "@vibest/state/vibest-model"
import { useEffect } from "react"

import { useApp, useLive } from "./context.ts"

export const useMarkSeen = (session: VibestSession["session"] | undefined, looking: boolean): void => {
  const { api } = useApp()
  const sessionId = session?.sessionId
  const environmentId = session?.environmentId
  const unseen = session?.needs === "look"
  const connected = useLive((state) => environmentId !== undefined && !isDisconnected(state, environmentId))

  useEffect(() => {
    if (looking && connected && unseen && sessionId !== undefined && environmentId !== undefined)
      void api.markSeen({ sessionId, environmentId }).catch(() => undefined)
  }, [api, connected, looking, unseen, sessionId, environmentId])
}
