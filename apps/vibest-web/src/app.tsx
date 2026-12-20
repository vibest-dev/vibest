import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createRouter, type RouterHistory, RouterProvider } from "@tanstack/react-router"
import type { WatchedState } from "@vibest/state/vibest-model"
import { createContext, useContext, useSyncExternalStore } from "react"

import type { Api } from "./api.ts"
import type { LiveStore } from "./live.ts"
import { routeTree } from "./routeTree.gen.ts"

export interface AppServices {
  readonly api: Api
  readonly live: LiveStore
}

const AppContext = createContext<AppServices | null>(null)

export const useApp = (): AppServices => {
  const app = useContext(AppContext)

  if (app === null) throw new Error("useApp outside App")

  return app
}

export const useLive = <T,>(select: (state: WatchedState) => T): T => {
  const { live } = useApp()

  return useSyncExternalStore(live.subscribe, () => select(live.getSnapshot()))
}

const MAIN_SCROLL = "[data-scroll-restoration-id=main]"

export const createAppRouter = (history?: RouterHistory) =>
  createRouter({
    routeTree,
    defaultPreload: "intent",
    scrollRestoration: true,
    scrollToTopSelectors: [MAIN_SCROLL],
    ...(history && { history }),
  })

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}

export const newQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: 1 } } })

export function App({
  services,
  queryClient,
  router,
}: {
  services: AppServices
  queryClient: QueryClient
  router: ReturnType<typeof createAppRouter>
}) {
  return (
    <AppContext value={services}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppContext>
  )
}
