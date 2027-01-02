import { useApp, useLive } from "@vibest/app-api/context"
import type { Conversation } from "@vibest/app-api/conversation"
import type { Row } from "@vibest/app-api/rows"
import { useRouter } from "expo-router"
import { createContext, type ReactNode, useContext } from "react"

import { agentHref } from "../routes.ts"
import { useToast } from "../toast.tsx"

export interface Shown {
  readonly title: string
  readonly body: ReactNode
}

export interface ChatPlace {
  readonly environmentId: string
  readonly sessionId: string
  readonly directory: string
  readonly harnesses: ReadonlyMap<string, string>
  readonly open: ReadonlySet<Row["key"]>
  readonly toggle: Conversation["toggle"]
  readonly show: (shown: Shown) => void
  readonly say: ((text: string) => void) | null
  readonly rewordOf: (itemId: string) => (() => void) | null
}

const PlaceContext = createContext<ChatPlace | null>(null)

export const ChatPlaceProvider = PlaceContext.Provider

export const useChatPlace = (): ChatPlace => {
  const place = useContext(PlaceContext)

  if (place === null) throw new Error("useChatPlace outside a conversation")

  return place
}

export const useDirectory = (): string | undefined => useContext(PlaceContext)?.directory

export const useOpenAgent = () => {
  const router = useRouter()
  const toast = useToast()
  const { api } = useApp()
  const sessions = useLive((state) => state.sessions)

  return (environmentId: string, sessionId: string) => {
    const known = sessions.find(
      ({ session }) => session.environmentId === environmentId && session.sessionId === sessionId,
    )

    const go = (projectId: string) => router.push(agentHref(environmentId, projectId, sessionId))

    if (known !== undefined) return go(known.session.projectId)

    void api
      .session(sessionId, environmentId)
      .then(({ session }) => go(session.projectId))
      .catch(() => toast({ text: "Couldn't open this agent", failed: true }))
  }
}
