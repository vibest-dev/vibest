import { render } from "@testing-library/react"
import { promiseApi } from "@vibest/app-api/api"
import { AppProvider, newQueryClient } from "@vibest/app-api/context"
import { makeDemo } from "@vibest/app-api/demo"
import { LiveStore } from "@vibest/app-api/live"
import { invalidateFor } from "@vibest/app-api/queries"
import { SeenStore } from "@vibest/app-api/seen"
import { ManagedRuntime } from "effect"
import type { ReactNode } from "react"

import { ThemeProvider } from "../src/theme.ts"
import { pushed } from "./expo-router.tsx"

class Relay {
  live: LiveStore | undefined
}

export const mount = () => {
  const relay = new Relay()
  const runtime = ManagedRuntime.make(makeDemo().layer({ expired: () => relay.live?.signedOut() }))
  const api = promiseApi(runtime)
  const queryClient = newQueryClient()
  const live = new LiveStore(api, invalidateFor(queryClient), 10)
  const failures: string[] = []

  const services = {
    api,
    live,
    notify: { done: () => undefined, failed: (title: string) => failures.push(title) },
    seen: new SeenStore(),
  }

  relay.live = live
  pushed.length = 0
  void live.start()

  const show = (screen: ReactNode) =>
    render(
      <ThemeProvider>
        <AppProvider queryClient={queryClient} services={services}>
          {screen}
        </AppProvider>
      </ThemeProvider>,
    )

  return {
    show,
    pushed,
    failures,
    done: async () => {
      live.stop()
      await runtime.dispose()
    },
  }
}
