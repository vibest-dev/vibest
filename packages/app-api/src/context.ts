import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { WatchedState } from "@vibest/state/vibest-model"
import { createContext, createElement, type ReactNode, useContext, useSyncExternalStore } from "react"

import type { Api } from "./api.ts"
import type { LiveStore } from "./live.ts"

export interface Notify {
  readonly done: (title: string) => void
  readonly failed: (title: string, error: Error) => void
}

export type Live = Pick<LiveStore, "subscribe" | "getSnapshot" | "hear">

export interface Services {
  readonly api: Api
  readonly live: Live
  readonly notify: Notify
}

const ServicesContext = createContext<Services | null>(null)

export const useApp = (): Services => {
  const app = useContext(ServicesContext)

  if (app === null) throw new Error("useApp outside AppProvider")

  return app
}

export const useLive = <T>(select: (state: WatchedState) => T): T => {
  const { live } = useApp()

  return useSyncExternalStore(live.subscribe, () => select(live.getSnapshot()))
}

export const TRANSCRIPTS = "transcripts"

export const newQueryClient = (log: (error: Error) => void = () => {}) => {
  const queryClient = new QueryClient({
    mutationCache: new MutationCache({ onError: (error) => log(error) }),
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: 1 } },
  })

  queryClient.setQueryDefaults([TRANSCRIPTS], { gcTime: Number.POSITIVE_INFINITY })

  return queryClient
}

export function AppProvider({
  services,
  queryClient,
  children,
}: {
  services: Services
  queryClient: QueryClient
  children: ReactNode
}) {
  return createElement(
    ServicesContext,
    { value: services },
    createElement(QueryClientProvider, { client: queryClient }, children),
  )
}
