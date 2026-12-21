import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { WatchedState } from "@vibest/state/vibest-model"
import { createContext, createElement, type ReactNode, useContext, useSyncExternalStore } from "react"

import type { Api } from "./api.ts"
import type { LiveStore } from "./live.ts"
import type { SeenStore } from "./seen.ts"

export interface Notify {
  readonly done: (title: string) => void
  readonly failed: (title: string, error: Error) => void
}

export interface Services {
  readonly api: Api
  readonly live: LiveStore
  readonly notify: Notify
  readonly seen: SeenStore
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

export const newQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: 1 } } })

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
