import { render } from "@testing-library/react"
import type { Api } from "@vibest/app-api/api"
import { AppProvider, newQueryClient } from "@vibest/app-api/context"
import { DEMO_COMPUTERS, makeDemo } from "@vibest/app-api/demo"
import { Fleet, type LastSeen } from "@vibest/app-api/fleet"
import { invalidateFor } from "@vibest/app-api/queries"
import type { ReactNode } from "react"

import { type Computers, ComputersContext } from "../src/computers.ts"
import { ThemeProvider } from "../src/theme.ts"
import { HomeProvider } from "../src/use-home.ts"
import { pushed } from "./expo-router.tsx"

Reflect.deleteProperty(Array.prototype, "toSorted")

const nothing = async () => undefined

export const mount = (own: Partial<Api> = {}, only?: string, lastSeen?: LastSeen) => {
  const demo = makeDemo()
  const links = demo.links.filter(({ computer }) => only === undefined || computer.id === only)
  const fleet = new Fleet(links, lastSeen ?? demo.lastSeen)
  const queryClient = newQueryClient()
  const failures: string[] = []

  const services = {
    api: { ...fleet.api, ...own },
    live: fleet,
    notify: { done: () => undefined, failed: (title: string) => failures.push(title) },
  }

  const computers: Computers = {
    list: DEMO_COMPUTERS,
    demo: true,
    refresh: nothing,
    wake: () => undefined,
    readLists: () => fleet.refresh(),
    remove: nothing,
    showDemo: nothing,
    leaveDemo: async () => false,
    lastAnswer: (environmentId) => fleet.lastAnswer(environmentId),
    hostName: (environmentId) => fleet.hostName(environmentId),
    way: (environmentId) => fleet.way(environmentId),
  }

  fleet.events.on(invalidateFor(queryClient))
  pushed.length = 0
  fleet.start()

  const show = (screen: ReactNode) =>
    render(
      <ThemeProvider>
        <ComputersContext value={computers}>
          <AppProvider queryClient={queryClient} services={services}>
            <HomeProvider>{screen}</HomeProvider>
          </AppProvider>
        </ComputersContext>
      </ThemeProvider>,
    )

  const drop = () => {
    for (const { live } of fleet.members) live.attempt.abort()
  }

  return { show, pushed, failures, fleet, api: fleet.api, push: demo.push, drop, done: () => fleet.stop() }
}
