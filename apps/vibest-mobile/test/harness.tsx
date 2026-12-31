import { cleanup, render, screen } from "@testing-library/react"
import type { Api } from "@vibest/app-api/api"
import { AppProvider, newQueryClient } from "@vibest/app-api/context"
import { DEMO_COMPUTERS, makeDemo } from "@vibest/app-api/demo"
import { Fleet, type LastSeen } from "@vibest/app-api/fleet"
import type { Computer } from "@vibest/app-api/pairing"
import { invalidateFor } from "@vibest/app-api/queries"
import { type ReactNode, useMemo, useState } from "react"
import { expect, vi } from "vitest"

import { type Computers, ComputersContext } from "../src/computers.ts"
import { YourDevicesProvider } from "../src/devices/context.tsx"
import type { DevicesDriver } from "../src/devices/driver.ts"
import type { DevicesPersistence } from "../src/devices/store.ts"
import { NotificationsProvider } from "../src/notifications.tsx"
import type { PushDriver } from "../src/push-driver.ts"
import { ThemeProvider } from "../src/theme.ts"
import { HomeProvider } from "../src/use-home.ts"
import { pushed } from "./expo-router.tsx"

Reflect.deleteProperty(Array.prototype, "toSorted")

const nothing = async () => undefined

export interface MountNotifications {
  readonly offered?: boolean
  readonly driver?: PushDriver
}

export interface MountYourDevices {
  readonly driver?: DevicesDriver
  readonly persistence?: DevicesPersistence
  readonly computers?: readonly Computer[]
}

export const mount = (
  own: Partial<Api> = {},
  only?: string,
  lastSeen?: LastSeen,
  notifications?: MountNotifications,
  yourDevices?: MountYourDevices,
) => {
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

  const saved = new Map((yourDevices?.computers ?? DEMO_COMPUTERS).map((each) => [each.id, each]))
  const addComputer = async (computer: Computer) => void saved.set(computer.id, computer)
  const refreshes = { count: 0 }

  const computers: Computers = {
    list: yourDevices?.computers ?? DEMO_COMPUTERS,
    demo: true,
    refresh: nothing,
    wake: () => undefined,
    readLists: () => fleet.refresh(),
    remove: nothing,
    showDemo: nothing,
    leaveDemo: async () => false,
    lastAnswer: (environmentId) => fleet.lastAnswer(environmentId),
    listReads: (environmentId) => fleet.listReads(environmentId),
    hostName: (environmentId) => fleet.hostName(environmentId),
    way: (environmentId) => fleet.way(environmentId),
    onConnected: (listener) =>
      fleet.events.on((item) => {
        if (item.type === "server.connected") listener(item.environmentId)
      }),
  }

  fleet.events.on(invalidateFor(queryClient))
  pushed.length = 0
  fleet.start()

  const Phone = ({ children }: { children: ReactNode }) => {
    const [list, setList] = useState(() => (saved.size === 0 ? computers.list : [...saved.values()]))

    const shared = useMemo(
      () => ({
        ...computers,
        list,
        refresh: async () => {
          refreshes.count += 1
          setList([...saved.values()])
        },
      }),
      [list],
    )

    return <ComputersContext value={shared}>{children}</ComputersContext>
  }

  const show = (screen: ReactNode) =>
    render(
      <ThemeProvider>
        <Phone>
          <AppProvider queryClient={queryClient} services={services}>
            <HomeProvider>
              <NotificationsProvider driver={notifications?.driver} offered={notifications?.offered}>
                <YourDevicesProvider
                  addComputer={addComputer}
                  driver={yourDevices?.driver}
                  offered={yourDevices === undefined ? undefined : true}
                  persistence={yourDevices?.persistence}
                >
                  {screen}
                </YourDevicesProvider>
              </NotificationsProvider>
            </HomeProvider>
          </AppProvider>
        </Phone>
      </ThemeProvider>,
    )

  const drop = () => {
    for (const { live } of fleet.members) live.attempt.abort()
  }

  return {
    show,
    saved,
    refreshes,
    pushed,
    failures,
    fleet,
    api: fleet.api,
    queryClient,
    push: demo.push,
    drop,
    done: () => fleet.stop(),
  }
}

const mounted: Array<ReturnType<typeof mount>> = []

export const open = (
  own?: Partial<Api>,
  only?: string,
  lastSeen?: LastSeen,
  notifications?: MountNotifications,
  yourDevices?: MountYourDevices,
) => {
  const app = mount(own, only, lastSeen, notifications, yourDevices)

  mounted.push(app)

  return app
}

export const button = (name: string | RegExp) => screen.findByRole("button", { name })

export const inOrder = (names: readonly (string | RegExp)[]) => {
  const found = names.map((name) => screen.getByText(name))

  for (const [i, node] of found.slice(1).entries())
    expect(found[i]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
}

export const closeMounted = async () => {
  cleanup()
  vi.useRealTimers()

  const apps = mounted.splice(0)

  for (const app of apps) await app.done()

  expect(apps.flatMap((app) => app.failures)).toEqual([])
}
