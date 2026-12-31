import { useApp } from "@vibest/app-api/context"
import type { Computer } from "@vibest/app-api/pairing"
import { useIsFocused } from "expo-router/react-navigation"
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react"

import { useAppOpen } from "../app-open.ts"
import { useComputers } from "../computers.ts"
import { useNotifications } from "../notifications.tsx"
import { phoneName } from "../phone-name.ts"
import { IOS } from "../platform.ts"
import { DemoDevicesStore } from "./demo.ts"
import { type DevicesDriver, devicesDriver } from "./driver.ts"
import {
  defaultPersistence,
  type DevicesActions,
  type DevicesPersistence,
  type DevicesSnapshot,
  DevicesStore,
  NOT_SIGNED_IN,
} from "./store.ts"

export const YOUR_DEVICES_OFFERED = false

export const LOOK_AGAIN_MS = 2000

export interface YourDevices {
  readonly offered: boolean
  readonly ownName: string
  readonly snapshot: DevicesSnapshot
  readonly store: DevicesActions
}

const YourDevicesContext = createContext<YourDevices>({
  offered: false,
  ownName: "",
  snapshot: NOT_SIGNED_IN,
  store: new DemoDevicesStore(),
})

export const useYourDevices = (): YourDevices => useContext(YourDevicesContext)

export const useWatchDevices = (): void => {
  const { snapshot, store } = useYourDevices()
  const focused = useIsFocused()
  const open = useAppOpen()
  const watched = snapshot.account !== null && focused && open

  useEffect(() => {
    if (!watched) return

    void store.sync()
    const timer = setInterval(() => void store.sync(), LOOK_AGAIN_MS)

    return () => clearInterval(timer)
  }, [store, watched])
}

export function YourDevicesProvider({
  offered,
  driver,
  persistence = defaultPersistence,
  addComputer,
  children,
}: {
  offered?: boolean
  driver?: DevicesDriver
  persistence?: DevicesPersistence
  addComputer: (computer: Computer) => Promise<void>
  children: ReactNode
}) {
  const { api, live } = useApp()
  const { list, demo, refresh, onConnected } = useComputers()
  const { token } = useNotifications()
  const open = useAppOpen()
  const latest = useRef({ api, live, list, token, addComputer, refresh })

  latest.current = { api, live, list, token, addComputer, refresh }

  const active = offered ?? (YOUR_DEVICES_OFFERED && IOS)
  const used = driver ?? (demo ? null : devicesDriver)

  const store = useMemo(
    () =>
      !active || used === null
        ? new DemoDevicesStore()
        : new DevicesStore(
            used,
            {
              listComputers: () => latest.current.list,
              isConnected: (id) =>
                latest.current.live
                  .getSnapshot()
                  .environments.some(({ environmentId, status }) => environmentId === id && status === "connected"),
              addDevice: (request) => latest.current.api.addDevice(request),
              removeDevice: (request) => latest.current.api.removeDevice(request),
              saveComputers: async (computers) => {
                for (const computer of computers) await latest.current.addComputer(computer)
                await latest.current.refresh()
              },
              getPushToken: () => latest.current.token ?? null,
            },
            persistence,
          ),
    [active, persistence, used],
  )

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const signedIn = snapshot.account !== null && store instanceof DevicesStore ? store : null

  useEffect(() => {
    if (signedIn !== null && open)
      void signedIn.renew(token === undefined ? {} : { pushToken: token }).then(() => signedIn.sync())
  }, [open, signedIn, token])

  useEffect(
    () => (signedIn === null ? undefined : onConnected((id) => void signedIn.onComputerConnected(id))),
    [onConnected, signedIn],
  )

  const value = useMemo<YourDevices>(
    () => ({ offered: active, ownName: used?.deviceName() ?? phoneName(), snapshot, store }),
    [active, snapshot, store, used],
  )

  return <YourDevicesContext value={value}>{children}</YourDevicesContext>
}
