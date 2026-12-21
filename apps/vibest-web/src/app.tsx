import type { QueryClient } from "@tanstack/react-query"
import { createRouter, type RouterHistory, RouterProvider } from "@tanstack/react-router"
import { AppProvider, type Notify, type Services } from "@vibest/app-api/context"
import { toastManager } from "@vibest/ui"

import { routeTree } from "./routeTree.gen.ts"

export const toasts: Notify = {
  done: (title) => toastManager.add({ title, type: "success" }),
  failed: (title, error) => toastManager.add({ title, description: String(error), type: "error" }),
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

export function App({
  services,
  queryClient,
  router,
}: {
  services: Services
  queryClient: QueryClient
  router: ReturnType<typeof createAppRouter>
}) {
  return (
    <AppProvider queryClient={queryClient} services={services}>
      <RouterProvider router={router} />
    </AppProvider>
  )
}
