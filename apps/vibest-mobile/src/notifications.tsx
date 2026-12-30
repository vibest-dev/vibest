import { isPushUnsupported } from "@vibest/app-api/connection-problem"
import { useApp } from "@vibest/app-api/context"
import type { Way } from "@vibest/app-api/fleet"
import { Id as EnvironmentId } from "@vibest/schema/environment-id"
import { Schema } from "effect"
import { useRouter } from "expo-router"
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"

import { useAppOpen } from "./app-open.ts"
import { useComputers } from "./computers.ts"
import { type Home, waitingIn } from "./home.ts"
import { Icon, ICONS } from "./icon.tsx"
import { useListTab } from "./list-tab.ts"
import { IOS } from "./platform.ts"
import { changePreferences, usePreferences } from "./preferences.ts"
import {
  type PermissionState,
  type PresentedPush,
  type PushData,
  type PushDriver,
  pushDriver,
  type PushResponse,
} from "./push-driver"
import { agentHref, askHref, ATTENTION } from "./routes.ts"
import { radius, space, useTheme } from "./theme.ts"
import { Button, Txt } from "./ui.tsx"
import { useHome } from "./use-home.ts"
import { useWide } from "./wide.ts"

export const NOTIFICATIONS_OFFERED = false

const isDeviceId = Schema.is(EnvironmentId)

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
  home: Home,
): readonly string[] =>
  presented.flatMap(({ identifier, data }) => {
    if (data === null || data.environmentId === undefined) return allReady && waitingIn(home) === 0 ? [identifier] : []

    if (!readyEnvironments.has(data.environmentId)) return []

    if (data.attentionId !== undefined)
      return home.asks.some(
        ({ ask }) => ask.environmentId === data.environmentId && ask.attentionId === data.attentionId,
      )
        ? []
        : [identifier]

    if (data.sessionId !== undefined)
      return home.needsYou.some(
        ({ session }) =>
          session.session.environmentId === data.environmentId && session.session.sessionId === data.sessionId,
      )
        ? []
        : [identifier]

    const stillOpen =
      home.asks.some(({ ask }) => ask.environmentId === data.environmentId) ||
      home.needsYou.some(({ session }) => session.session.environmentId === data.environmentId)

    return stillOpen ? [] : [identifier]
  })

export interface NotificationsState {
  readonly offered: boolean
  readonly enabled: boolean
  readonly active: boolean
  readonly permission: PermissionState
  readonly prompted: boolean
  readonly busy: boolean
  readonly driver: PushDriver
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
  const { list, way, onConnected } = useComputers()
  const { state, home, unread } = useHome()
  const open = useAppOpen()
  const { notifications, notificationsPrompted } = usePreferences()
  const enabled = notifications === true
  const prompted = notificationsPrompted === true
  const [permission, setPermission] = useState<PermissionState>("undetermined")
  const [busy, setBusy] = useState(false)
  const [unsupported, setUnsupported] = useState<ReadonlySet<string>>(() => new Set())
  const active = offered && enabled && permission === "granted"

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

  const latest = useRef({ api, list, way, connectedDirect, active, driver })

  latest.current = { api, list, way, connectedDirect, active, driver }

  const markUnsupported = useCallback((environmentId: string, needsNewer: boolean) => {
    setUnsupported((before) => {
      if (before.has(environmentId) === needsNewer) return before

      const next = new Set(before)

      if (needsNewer) next.add(environmentId)
      else next.delete(environmentId)

      return next
    })
  }, [])

  const registerOne = useCallback(
    async (environmentId: string, tokenOverride?: string) => {
      const current = latest.current

      if (!current.active) return

      const computer = current.list.find((each) => each.id === environmentId)

      if (computer === undefined || !isDeviceId(computer.deviceId) || current.way(environmentId) !== "direct") return

      const [token, publicKey] = await Promise.all([
        tokenOverride === undefined ? current.driver.getToken() : Promise.resolve(tokenOverride),
        current.driver.getPublicKey(),
      ])

      if (token === null || publicKey === null) return

      try {
        await current.api.setPush({
          environmentId: computer.id,
          deviceId: computer.deviceId,
          token,
          publicKey,
        })
        markUnsupported(computer.id, false)
      } catch (error) {
        if (error instanceof Error && isPushUnsupported(error)) markUnsupported(computer.id, true)
      }
    },
    [markUnsupported],
  )

  const registerAll = useCallback(
    async (tokenOverride?: string) => {
      const current = latest.current

      if (!current.active || current.connectedDirect.length === 0) return

      const [token, publicKey] = await Promise.all([
        tokenOverride === undefined ? current.driver.getToken() : Promise.resolve(tokenOverride),
        current.driver.getPublicKey(),
      ])

      if (token === null || publicKey === null) return

      await Promise.allSettled(
        current.connectedDirect.map(async (computer) => {
          try {
            await current.api.setPush({
              environmentId: computer.id,
              deviceId: computer.deviceId,
              token,
              publicKey,
            })
            markUnsupported(computer.id, false)
          } catch (error) {
            if (error instanceof Error && isPushUnsupported(error)) markUnsupported(computer.id, true)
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
    if (!active) return

    void registerAll()
  }, [active, connectedDirectKey, registerAll])

  useEffect(() => {
    if (!active) return

    const stopConnected = onConnected((environmentId) => {
      void registerOne(environmentId)
    })

    const stopToken = driver.onTokenChange((token) => {
      void registerAll(token)
    })

    return () => {
      stopConnected()
      stopToken()
    }
  }, [active, driver, onConnected, registerAll, registerOne])

  const readyEnvironments = useMemo(
    () =>
      new Set(
        state.environments.flatMap(({ environmentId, status }) =>
          status === "connected" && !unread.includes(environmentId) ? [environmentId] : [],
        ),
      ),
    [state.environments, unread],
  )

  const allReady =
    state.environments.length > 0 &&
    state.environments.every(({ environmentId }) => readyEnvironments.has(environmentId))

  const clearKey = [
    ...[...readyEnvironments].sort(),
    "|",
    ...home.asks.map(({ ask }) => `${ask.environmentId}:${ask.attentionId}`),
    "|",
    ...home.needsYou.map(({ session }) => `${session.session.environmentId}:${session.session.sessionId}`),
  ].join(",")

  useEffect(() => {
    if (!offered || !enabled || !open || readyEnvironments.size === 0) return

    let cancelled = false

    void driver.getPresented().then((presented) => {
      if (cancelled) return

      const ids = closedNotificationIds(presented, readyEnvironments, allReady, home)

      if (ids.length > 0) void Promise.allSettled(ids.map((id) => driver.dismiss(id)))
    })

    return () => {
      cancelled = true
    }
  }, [allReady, clearKey, driver, enabled, home, offered, open, readyEnvironments])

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
      setUnsupported(new Set())

      const current = latest.current

      await Promise.allSettled(
        current.connectedDirect.map((computer) =>
          current.api.removePush({ environmentId: computer.id, deviceId: computer.deviceId }),
        ),
      )
      await driver.unregister()
    } finally {
      setBusy(false)
    }
  }, [driver])

  const openSettings = useCallback(() => driver.openSettings(), [driver])

  const needsUpgrade = useCallback((environmentId: string) => unsupported.has(environmentId), [unsupported])

  const value = useMemo<NotificationsState>(
    () => ({
      offered,
      enabled,
      active,
      permission,
      prompted,
      busy,
      driver,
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
      permission,
      prompted,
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

export function NotificationOpener() {
  const router = useRouter()
  const wide = useWide()
  const { show } = useListTab()
  const { offered, driver } = useNotifications()
  const handled = useRef(new Set<string>())
  const nav = useRef({ router, wide, show })

  nav.current = { router, wide, show }

  useEffect(() => {
    if (!offered) return

    const open = (response: PushResponse) => {
      if (handled.current.has(response.identifier)) return
      handled.current.add(response.identifier)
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
    }

    const initial = driver.getLastResponse()

    if (initial !== null) open(initial)

    return driver.onResponse(open)
  }, [driver, offered])

  return null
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
