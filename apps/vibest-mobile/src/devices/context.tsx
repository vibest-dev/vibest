import { useApp, useLive } from "@vibest/app-api/context"
import type { Computer } from "@vibest/app-api/pairing"
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import { useAppOpen } from "../app-open.ts"
import { useComputers } from "../computers.ts"
import { useNotifications } from "../notifications.tsx"
import { IOS } from "../platform.ts"
import { DemoDevicesStore } from "./demo.ts"
import { defaultDeviceName, type DevicesDriver, devicesDriver } from "./driver"
import {
  defaultPersistence,
  type DevicesBridge,
  type DevicesPersistence,
  type DevicesSnapshot,
  DevicesStore,
  type RemoveMissed,
} from "./store.ts"

export const YOUR_DEVICES_OFFERED = false

const ACTIVE_PAIRING_POLL_MS = 2000

export interface YourDevicesState {
  readonly offered: boolean
  readonly demo: boolean
  readonly ownName: string
  readonly snapshot: DevicesSnapshot
  readonly signIn: (news: boolean) => Promise<boolean>
  readonly sync: () => Promise<boolean>
  readonly allow: (pairId: string) => Promise<void>
  readonly reject: (pairId: string) => void
  readonly confirmSameNumber: (pairId: string) => Promise<void>
  readonly removeDevice: (phoneId: string) => Promise<RemoveMissed | null>
  readonly signOut: () => Promise<boolean>
  readonly deleteAccount: () => Promise<boolean>
  readonly turnOffNews: () => Promise<boolean>
  readonly shareComputer: (computer: Computer) => Promise<void>
  readonly clearRemoveMissed: () => void
}

const DISABLED_SNAPSHOT: DevicesSnapshot = {
  account: null,
  serverPhones: [],
  trusted: {},
  pairings: [],
  incomingPending: {},
  incomingTooOld: {},
  removeMissed: null,
  serviceError: null,
  busy: false,
  syncing: false,
  waitingForComputers: false,
}

const DISABLED_STATE: YourDevicesState = {
  offered: false,
  demo: false,
  ownName: "iPhone",
  snapshot: DISABLED_SNAPSHOT,
  signIn: async () => false,
  sync: async () => false,
  allow: async () => undefined,
  reject: () => undefined,
  confirmSameNumber: async () => undefined,
  removeDevice: async () => null,
  signOut: async () => false,
  deleteAccount: async () => false,
  turnOffNews: async () => false,
  shareComputer: async () => undefined,
  clearRemoveMissed: () => undefined,
}

const YourDevicesContext = createContext<YourDevicesState | null>(null)

export const useOptionalYourDevices = (): YourDevicesState => useContext(YourDevicesContext) ?? DISABLED_STATE

export const useYourDevices = (): YourDevicesState => {
  const value = useContext(YourDevicesContext)

  if (value === null) throw new Error("useYourDevices outside YourDevicesProvider")

  return value
}

export function YourDevicesProvider({
  offered,
  driver,
  persistence = defaultPersistence,
  saveComputer,
  children,
}: {
  offered?: boolean
  driver?: DevicesDriver
  persistence?: DevicesPersistence
  saveComputer?: (computer: Computer) => Promise<void>
  children: ReactNode
}) {
  const { api } = useApp()
  const { list, demo, refresh, onConnected } = useComputers()
  const environments = useLive((state) => state.environments)
  const notifications = useNotifications()
  const open = useAppOpen()

  const active = offered ?? ((YOUR_DEVICES_OFFERED || demo) && IOS)
  const useDemo = demo && driver === undefined

  const connectedIds = useMemo(
    () => new Set(environments.flatMap(({ environmentId, status }) => (status === "connected" ? [environmentId] : []))),
    [environments],
  )

  const latest = useRef({ api, list, connectedIds, notifications, saveComputer, refresh })

  latest.current = { api, list, connectedIds, notifications, saveComputer, refresh }

  const [demoStore] = useState(() => new DemoDevicesStore())

  const liveStore = useMemo(() => {
    if (!active || useDemo) return null

    const bridge: DevicesBridge = {
      listComputers: () => latest.current.list,
      isConnected: (environmentId) => latest.current.connectedIds.has(environmentId),
      addDevice: (request) => latest.current.api.addDevice(request),
      removeDevice: (request) => latest.current.api.removeDevice(request),
      saveComputer: async (computer) => {
        if (latest.current.saveComputer !== undefined) await latest.current.saveComputer(computer)

        await latest.current.refresh()
      },
      getPushToken: async () =>
        latest.current.notifications.active ? latest.current.notifications.driver.getToken() : null,
    }

    return new DevicesStore(driver ?? devicesDriver, bridge, persistence)
  }, [active, driver, persistence, useDemo])

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!active) return () => undefined

      return liveStore === null ? demoStore.subscribe(listener) : liveStore.subscribe(listener)
    },
    [active, demoStore, liveStore],
  )

  const getSnapshot = useCallback((): DevicesSnapshot => {
    if (!active) return DISABLED_SNAPSHOT

    return liveStore === null ? demoStore.getSnapshot() : liveStore.getSnapshot()
  }, [active, demoStore, liveStore])

  const snapshot = useSyncExternalStore(subscribe, getSnapshot)
  const signedIn = snapshot.account !== null
  const activePairing = snapshot.pairings.length > 0 || snapshot.waitingForComputers

  useEffect(() => {
    if (!active || liveStore === null || !signedIn || !open) return

    void liveStore.renew().then(() => liveStore.sync())
  }, [active, liveStore, open, signedIn])

  useEffect(() => {
    if (!active || liveStore === null || !signedIn) return

    if (!notifications.active) {
      void liveStore.renew({ pushToken: null })

      return
    }

    void notifications.driver.getToken().then((token) => {
      if (token !== null) void liveStore.renew({ pushToken: token })
    })

    return notifications.driver.onTokenChange((token) => {
      void liveStore.renew({ pushToken: token })
    })
  }, [active, liveStore, notifications.active, notifications.driver, signedIn])

  useEffect(() => {
    if (!active || liveStore === null || !signedIn) return

    return onConnected((environmentId) => {
      void liveStore.onComputerConnected(environmentId)
    })
  }, [active, liveStore, onConnected, signedIn])

  useEffect(() => {
    if (!active || liveStore === null || !signedIn || !open || !activePairing) return

    const timer = setInterval(() => {
      void liveStore.sync()
    }, ACTIVE_PAIRING_POLL_MS)

    return () => clearInterval(timer)
  }, [active, activePairing, liveStore, open, signedIn])

  const ownName = useMemo(() => (driver !== undefined ? driver.deviceName() : defaultDeviceName()), [driver])

  const actions = useMemo(() => {
    if (!active) {
      return {
        signIn: DISABLED_STATE.signIn,
        sync: DISABLED_STATE.sync,
        allow: DISABLED_STATE.allow,
        reject: DISABLED_STATE.reject,
        confirmSameNumber: DISABLED_STATE.confirmSameNumber,
        removeDevice: DISABLED_STATE.removeDevice,
        signOut: DISABLED_STATE.signOut,
        deleteAccount: DISABLED_STATE.deleteAccount,
        turnOffNews: DISABLED_STATE.turnOffNews,
        shareComputer: DISABLED_STATE.shareComputer,
        clearRemoveMissed: DISABLED_STATE.clearRemoveMissed,
      }
    }

    if (liveStore === null) {
      return {
        signIn: (news: boolean) => demoStore.signIn(news),
        sync: () => demoStore.sync(),
        allow: (pairId: string) => demoStore.allow(pairId),
        reject: (pairId: string) => demoStore.reject(pairId),
        confirmSameNumber: (pairId: string) => demoStore.confirmSameNumber(pairId),
        removeDevice: (phoneId: string) => demoStore.removeDevice(phoneId),
        signOut: () => demoStore.signOut(),
        deleteAccount: () => demoStore.deleteAccount(),
        turnOffNews: () => demoStore.turnOffNews(),
        shareComputer: async () => undefined,
        clearRemoveMissed: () => demoStore.clearRemoveMissed(),
      }
    }

    return {
      signIn: (news: boolean) => liveStore.signIn(news),
      sync: () => liveStore.sync(),
      allow: (pairId: string) => liveStore.allow(pairId),
      reject: (pairId: string) => liveStore.reject(pairId),
      confirmSameNumber: (pairId: string) => liveStore.confirmSameNumber(pairId),
      removeDevice: (phoneId: string) => liveStore.removeDevice(phoneId),
      signOut: () => liveStore.signOut(),
      deleteAccount: () => liveStore.deleteAccount(),
      turnOffNews: () => liveStore.turnOffNews(),
      shareComputer: (computer: Computer) => liveStore.shareComputer(computer),
      clearRemoveMissed: () => liveStore.clearRemoveMissed(),
    }
  }, [active, demoStore, liveStore])

  const value = useMemo<YourDevicesState>(() => {
    if (!active) return DISABLED_STATE

    return {
      offered: true,
      demo: liveStore === null,
      ownName,
      snapshot,
      ...actions,
    }
  }, [actions, active, liveStore, ownName, snapshot])

  return <YourDevicesContext value={value}>{children}</YourDevicesContext>
}
