import { isPushUnsupported } from "@vibest/app-api/connection-problem"
import { useApp } from "@vibest/app-api/context"
import type { Way } from "@vibest/app-api/fleet"
import type { Computer } from "@vibest/app-api/pairing"
import type { AttentionRead, OpenAsk } from "@vibest/app-api/project-data"
import { Id as EnvironmentId } from "@vibest/schema/environment-id"
import { isAsking } from "@vibest/state/project-focus"
import type { VibestSession } from "@vibest/state/vibest-model"
import { Predicate, Schema } from "effect"
import { useRouter } from "expo-router"
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"

import { useAppOpen } from "./app-open.ts"
import { useComputers } from "./computers.ts"
import { Icon, ICONS } from "./icon.tsx"
import { useListTab } from "./list-tab.ts"
import { IOS } from "./platform.ts"
import { changePreferences, readPreferences, usePreferences } from "./preferences.ts"
import { type PermissionState, type PresentedPush, type PushData, type PushDriver, pushDriver } from "./push-driver"
import { agentHref, askHref, ATTENTION, DEVICES } from "./routes.ts"
import { radius, space, useTheme } from "./theme.ts"
import { Button, Txt } from "./ui.tsx"
import { useHome } from "./use-home.ts"
import { useWide } from "./wide.ts"

export const NOTIFICATIONS_OFFERED = false

const isDeviceId = Schema.is(EnvironmentId)

const isPushRemoved = (error: Error): boolean => isPushUnsupported(error) || Predicate.isTagged(error, "DeviceNotFound")

const recordRegistered = (environmentId: string, registered: boolean): void => {
  const before = readPreferences().notificationsRegistered ?? []

  if (registered) {
    if (before.includes(environmentId)) return

    changePreferences({ notificationsRegistered: [...before, environmentId] })

    return
  }

  if (!before.includes(environmentId)) return

  changePreferences({ notificationsRegistered: before.filter((each) => each !== environmentId) })
}

const WAY_TEXT: Readonly<Record<Way, string | undefined>> = {
  direct: undefined,
  through: "Through another environment",
  signed_out: "Phone signed out, connected through another environment",
}

export const environmentNotificationNote = (way: Way, needsUpgrade: boolean, active: boolean): string | undefined => {
  const base = WAY_TEXT[way]

  if (!active) return base

  if (way === "direct") return needsUpgrade ? "Needs a newer Vibest for notifications" : undefined

  return `${base} · Connect it directly to be notified`
}

export const pushHrefOf = (data: PushData | null): string => {
  if (data === null) return ATTENTION

  if (data.screen === "devices") return DEVICES

  const { environmentId, projectId, attentionId, sessionId } = data

  if (environmentId !== undefined && projectId !== undefined && attentionId !== undefined)
    return askHref(environmentId, projectId, attentionId)

  if (environmentId !== undefined && projectId !== undefined && sessionId !== undefined)
    return agentHref(environmentId, projectId, sessionId)

  return ATTENTION
}

export const closedNotificationIds = (
  presented: readonly PresentedPush[],
  readyEnvironments: ReadonlySet<string>,
  allReady: boolean,
  asks: readonly OpenAsk[],
  askingSessions: readonly VibestSession[],
): readonly string[] =>
  presented.flatMap(({ identifier, data }) => {
    if (data?.screen === "devices") return []

    if (data === null || data.environmentId === undefined)
      return allReady && asks.length === 0 && askingSessions.length === 0 ? [identifier] : []

    if (!readyEnvironments.has(data.environmentId)) return []

    if (data.attentionId !== undefined)
      return asks.some(({ ask }) => ask.environmentId === data.environmentId && ask.attentionId === data.attentionId)
        ? []
        : [identifier]

    if (data.sessionId !== undefined)
      return askingSessions.some(
        ({ session }) => session.environmentId === data.environmentId && session.sessionId === data.sessionId,
      )
        ? []
        : [identifier]

    const stillOpen =
      asks.some(({ ask }) => ask.environmentId === data.environmentId) ||
      askingSessions.some(({ session }) => session.environmentId === data.environmentId)

    return stillOpen ? [] : [identifier]
  })

type Desired = "on" | "off" | "pending"

interface FreshBaseline {
  readonly lists: ReadonlyMap<string, number>
  readonly attention: ReadonlyMap<string, number>
}

const initialBaseline = (
  attentionReads: ReadonlyMap<string, AttentionRead>,
  unread: readonly string[],
): FreshBaseline => ({
  lists: new Map(),
  attention: new Map(
    [...attentionReads.entries()].flatMap(([environmentId, read]) =>
      unread.includes(environmentId) ? [[environmentId, read.count] as const] : [],
    ),
  ),
})

const snapshotBaseline = (
  environmentIds: readonly string[],
  listReads: (environmentId: string) => number,
  attentionReads: ReadonlyMap<string, AttentionRead>,
): FreshBaseline => ({
  lists: new Map(environmentIds.map((environmentId) => [environmentId, listReads(environmentId)] as const)),
  attention: new Map(
    [...attentionReads.entries()].map(([environmentId, read]) => [environmentId, read.count] as const),
  ),
})

interface SyncTrack {
  readonly epoch: Map<string, number>
  readonly sent: Map<string, string>
  readonly removing: Set<string>
  hadOn: boolean
  unregistered: boolean
}

export interface NotificationsState {
  readonly offered: boolean
  readonly enabled: boolean
  readonly active: boolean
  readonly permission: PermissionState
  readonly prompted: boolean
  readonly busy: boolean
  readonly driver: PushDriver
  readonly token: string | null | undefined
  readonly needsUpgrade: (environmentId: string) => boolean
  readonly turnOn: () => Promise<void>
  readonly turnOff: () => Promise<void>
  readonly openSettings: () => Promise<void>
  readonly dismissCard: () => void
}

const NotificationsContext = createContext<NotificationsState | null>(null)

export const useNotifications = (): NotificationsState => {
  const value = useContext(NotificationsContext)

  if (value === null) throw new Error("useNotifications outside NotificationsProvider")

  return value
}

export function NotificationsProvider({
  offered = NOTIFICATIONS_OFFERED && IOS,
  driver = pushDriver,
  children,
}: {
  offered?: boolean
  driver?: PushDriver
  children: ReactNode
}) {
  const { api } = useApp()
  const { list, way, listReads, onConnected } = useComputers()
  const { state, home, unread, attentionReads } = useHome()
  const open = useAppOpen()
  const { notifications, notificationsPrompted } = usePreferences()
  const enabled = notifications === true
  const prompted = notificationsPrompted === true
  const [permission, setPermission] = useState<PermissionState | null>(null)
  const [token, setToken] = useState<string | null>()
  const [busy, setBusy] = useState(false)
  const [unsupported, setUnsupported] = useState<ReadonlySet<string>>(() => new Set())

  const desired: Desired =
    !offered || !enabled ? "off" : permission === null ? "pending" : permission === "granted" ? "on" : "off"

  const active = desired === "on"

  const connectedIds = useMemo(
    () =>
      new Set(
        state.environments.flatMap(({ environmentId, status }) => (status === "connected" ? [environmentId] : [])),
      ),
    [state.environments],
  )

  const connectedDirect = useMemo(
    () =>
      list.filter(
        (computer) => isDeviceId(computer.deviceId) && connectedIds.has(computer.id) && way(computer.id) === "direct",
      ),
    [connectedIds, list, way],
  )

  const connectedDirectKey = connectedDirect.map((computer) => `${computer.id}:${computer.deviceId}`).join(",")

  const latest = useRef({ api, list, way, connectedDirect, desired, driver })

  latest.current = { api, list, way, connectedDirect, desired, driver }

  const track = useRef<SyncTrack>({
    epoch: new Map(),
    sent: new Map(),
    removing: new Set(),
    hadOn: false,
    unregistered: false,
  })

  const markUnsupported = useCallback((environmentId: string, needsNewer: boolean) => {
    setUnsupported((before) => {
      if (before.has(environmentId) === needsNewer) return before

      const next = new Set(before)

      if (needsNewer) next.add(environmentId)
      else next.delete(environmentId)

      return next
    })
  }, [])

  const sync = useCallback(
    async (
      targets: readonly Computer[],
      options: {
        readonly token?: string
        readonly desired?: "on" | "off"
        readonly forceUnregister?: boolean
      } = {},
    ) => {
      const current = latest.current
      const wanted = options.desired ?? current.desired

      if (wanted === "pending") return

      const direct = targets.filter(
        (computer) => isDeviceId(computer.deviceId) && current.way(computer.id) === "direct",
      )

      if (wanted === "off") {
        setToken(null)
        track.current.sent.clear()
        setUnsupported((before) => (before.size === 0 ? before : new Set()))

        const registered = readPreferences().notificationsRegistered ?? []

        const shouldUnregister =
          !track.current.unregistered &&
          (options.forceUnregister === true || registered.length > 0 || track.current.hadOn)

        if (shouldUnregister) track.current.unregistered = true

        const toRemove = direct.filter(
          (computer) => registered.includes(computer.id) && !track.current.removing.has(computer.id),
        )

        await Promise.allSettled([
          ...toRemove.map(async (computer) => {
            track.current.removing.add(computer.id)

            try {
              await current.api.removePush({ environmentId: computer.id, deviceId: computer.deviceId })
              recordRegistered(computer.id, false)
            } catch (error) {
              if (error instanceof Error && isPushRemoved(error)) recordRegistered(computer.id, false)
            } finally {
              track.current.removing.delete(computer.id)
            }
          }),
          ...(shouldUnregister ? [current.driver.unregister()] : []),
        ])

        return
      }

      if (direct.length === 0) return

      const [token, publicKey] = await Promise.all([
        options.token === undefined ? current.driver.getToken() : Promise.resolve(options.token),
        current.driver.getPublicKey(),
      ])

      if (token === null || publicKey === null || latest.current.desired !== "on") return

      setToken(token)
      track.current.hadOn = true
      track.current.unregistered = false

      const toSend = direct.flatMap((computer) => {
        const epoch = track.current.epoch.get(computer.id) ?? 0
        const signature = `${epoch}:${computer.deviceId}:${token}:${publicKey}`

        if (track.current.sent.get(computer.id) === signature) return []

        track.current.sent.set(computer.id, signature)

        return [{ computer, signature }]
      })

      if (toSend.length === 0) return

      await Promise.allSettled(
        toSend.map(async ({ computer, signature }) => {
          try {
            await latest.current.api.setPush({
              environmentId: computer.id,
              deviceId: computer.deviceId,
              token,
              publicKey,
            })
            recordRegistered(computer.id, true)
            markUnsupported(computer.id, false)
          } catch (error) {
            if (error instanceof Error && isPushUnsupported(error)) {
              markUnsupported(computer.id, true)

              return
            }

            if (track.current.sent.get(computer.id) === signature) track.current.sent.delete(computer.id)
          }
        }),
      )
    },
    [markUnsupported],
  )

  useEffect(() => {
    if (!offered) return

    driver.suppressForeground()
  }, [driver, offered])

  useEffect(() => {
    if (!offered || !open) return

    let cancelled = false

    void driver.getPermission().then((next) => {
      if (!cancelled) setPermission(next)
    })

    return () => {
      cancelled = true
    }
  }, [driver, offered, open])

  useEffect(() => {
    if (!offered || desired === "pending") return

    void sync(latest.current.connectedDirect)
  }, [connectedDirectKey, desired, offered, sync])

  useEffect(() => {
    if (!offered) return

    return onConnected((environmentId) => {
      track.current.epoch.set(environmentId, (track.current.epoch.get(environmentId) ?? 0) + 1)

      const computer = latest.current.list.find((each) => each.id === environmentId)

      if (computer !== undefined) void sync([computer])
    })
  }, [offered, onConnected, sync])

  useEffect(() => {
    if (!active) return

    return driver.onTokenChange((token) => {
      void sync(latest.current.connectedDirect, { token })
    })
  }, [active, driver, sync])

  const [wasOpen, setWasOpen] = useState(open)
  const [prevListReads, setPrevListReads] = useState(() => listReads)
  const [baseline, setBaseline] = useState<FreshBaseline>(() => initialBaseline(attentionReads, unread))

  if (prevListReads !== listReads) {
    setPrevListReads(() => listReads)
    setBaseline((before) => ({ ...before, lists: new Map() }))
  }

  if (wasOpen !== open) {
    setWasOpen(open)

    if (open) {
      setBaseline(
        snapshotBaseline(
          state.environments.map(({ environmentId }) => environmentId),
          listReads,
          attentionReads,
        ),
      )
    }
  }

  const askingSessions = useMemo(() => state.sessions.filter(isAsking), [state.sessions])

  const readyEnvironments = useMemo(() => {
    const ready = new Set<string>()

    for (const { environmentId, status } of state.environments) {
      if (status !== "connected") continue

      if (listReads(environmentId) <= (baseline.lists.get(environmentId) ?? 0)) continue

      const read = attentionReads.get(environmentId)

      if (
        read !== undefined &&
        (read.fetching || unread.includes(environmentId) || read.count <= (baseline.attention.get(environmentId) ?? 0))
      )
        continue

      ready.add(environmentId)
    }

    return ready
  }, [attentionReads, baseline, listReads, state, unread])

  const allReady =
    state.environments.length > 0 &&
    state.environments.every(({ environmentId }) => readyEnvironments.has(environmentId))

  const clearKey = [
    ...[...readyEnvironments].sort(),
    "|",
    ...home.asks.map(({ ask }) => `${ask.environmentId}:${ask.attentionId}`),
    "|",
    ...askingSessions.map(({ session }) => `${session.environmentId}:${session.sessionId}`),
  ].join(",")

  useEffect(() => {
    if (!offered || !enabled || !open || readyEnvironments.size === 0) return

    let cancelled = false

    void driver.getPresented().then((presented) => {
      if (cancelled) return

      const ids = closedNotificationIds(presented, readyEnvironments, allReady, home.asks, askingSessions)

      if (ids.length > 0) void Promise.allSettled(ids.map((id) => driver.dismiss(id)))
    })

    return () => {
      cancelled = true
    }
  }, [allReady, askingSessions, clearKey, driver, enabled, home.asks, offered, open, readyEnvironments])

  const dismissCard = useCallback(() => {
    changePreferences({ notificationsPrompted: true })
  }, [])

  const turnOn = useCallback(async () => {
    setBusy(true)

    try {
      const next = await driver.requestPermission()

      setPermission(next)
      changePreferences({ notifications: next === "granted", notificationsPrompted: true })
    } finally {
      setBusy(false)
    }
  }, [driver])

  const turnOff = useCallback(async () => {
    setBusy(true)

    try {
      changePreferences({ notifications: false })
      await sync(latest.current.connectedDirect, { desired: "off", forceUnregister: true })
    } finally {
      setBusy(false)
    }
  }, [sync])

  const openSettings = useCallback(() => driver.openSettings(), [driver])

  const needsUpgrade = useCallback((environmentId: string) => unsupported.has(environmentId), [unsupported])

  const shownPermission = permission ?? "undetermined"

  const value = useMemo<NotificationsState>(
    () => ({
      offered,
      enabled,
      active,
      permission: shownPermission,
      prompted,
      busy,
      driver,
      token,
      needsUpgrade,
      turnOn,
      turnOff,
      openSettings,
      dismissCard,
    }),
    [
      active,
      busy,
      dismissCard,
      driver,
      enabled,
      needsUpgrade,
      offered,
      openSettings,
      prompted,
      shownPermission,
      token,
      turnOff,
      turnOn,
    ],
  )

  return <NotificationsContext value={value}>{children}</NotificationsContext>
}

export function NotificationsCard() {
  const theme = useTheme()
  const { offered, enabled, permission, prompted, busy, turnOn, dismissCard } = useNotifications()

  if (!offered || enabled || prompted || permission === "denied") return null

  return (
    <View
      style={[styles.card, { backgroundColor: theme.card, borderColor: theme.separator }]}
      testID="notifications-card"
    >
      <View style={styles.cardHead}>
        <View style={[styles.cardIcon, { backgroundColor: theme.tintFill }]}>
          <Icon color={theme.tint} name={ICONS.attention} size={20} />
        </View>
        <View style={styles.cardText}>
          <Txt kind="label">Ring when an agent needs you</Txt>
          <Txt kind="small">Get a notification after an agent waits a minute, even while the app is closed.</Txt>
        </View>
      </View>
      <View style={styles.cardActions}>
        <Button busy={busy} disabled={busy} onPress={() => void turnOn()} small>
          Turn on
        </Button>
        <Button disabled={busy} kind="plain" onPress={dismissCard} small>
          Not now
        </Button>
      </View>
    </View>
  )
}

function ActiveNotificationOpener({ driver }: { driver: PushDriver }) {
  const router = useRouter()
  const wide = useWide()
  const { show } = useListTab()
  const response = driver.useLastResponse()
  const nav = useRef({ router, wide, show })

  nav.current = { router, wide, show }

  useEffect(() => {
    if (response === null) return

    driver.clearLastResponse()

    const href = pushHrefOf(response.data)
    const current = nav.current

    if (href === ATTENTION && current.wide !== null) {
      current.show("attention")

      if (!current.wide.shown) current.wide.toggle()

      if (current.router.canDismiss()) current.router.dismissAll()

      return
    }

    current.router.push(href)
  }, [driver, response])

  return null
}

export function NotificationOpener({ offered: extraOffered = false }: { offered?: boolean } = {}) {
  const { offered, driver } = useNotifications()

  return offered || extraOffered ? <ActiveNotificationOpener driver={driver} /> : null
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.group,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.md,
  },
  cardHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
  },
  cardIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  cardText: {
    flex: 1,
    gap: space.xs,
  },
  cardActions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.sm,
  },
})
