import { act, cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { PushRegistrationRequest, PushRemovalRequest } from "@vibest/app-api/api"
import { DEMO, DEMO_LAPTOP, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { DEMO_DEVICE } from "@vibest/app-api/demo-data"
import { EndpointNotFound } from "@vibest/schema/error"
import { AppState, type AppStateStatus } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { NOTIFICATIONS_OFFERED, NotificationOpener, pushHrefOf } from "../src/notifications.tsx"
import { changePreferences } from "../src/preferences.ts"
import type { PermissionState, PresentedPush, PushDriver, PushResponse } from "../src/push-driver.ts"
import { AttentionScreen } from "../src/screens/attention.tsx"
import { ComputerScreen } from "../src/screens/computer.tsx"
import { SettingsScreen } from "../src/screens/settings.tsx"
import { closeMounted, open } from "./harness.tsx"

const PUBLIC_KEY = "Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw="

const makeDriver = (
  initial: {
    permission?: PermissionState
    requestResult?: PermissionState
    token?: string | null
    publicKey?: string | null
    lastResponse?: PushResponse | null
    presented?: PresentedPush[]
  } = {},
) => {
  const tokenListeners = new Set<(token: string) => void>()
  const responseListeners = new Set<(response: PushResponse) => void>()

  const state = {
    permission: initial.permission ?? ("undetermined" as PermissionState),
    requestResult: initial.requestResult ?? ("granted" as PermissionState),
    token: initial.token === undefined ? "apns-token-1" : initial.token,
    publicKey: initial.publicKey === undefined ? PUBLIC_KEY : initial.publicKey,
    lastResponse: initial.lastResponse ?? null,
    presented: [...(initial.presented ?? [])],
    calls: {
      getPermission: 0,
      requestPermission: 0,
      getToken: 0,
      unregister: 0,
      clearLastResponse: 0,
      openSettings: 0,
      suppressForeground: 0,
    },
    dismissed: new Array<string>(),
  }

  const driver: PushDriver = {
    getPermission: async () => {
      state.calls.getPermission += 1

      return state.permission
    },
    requestPermission: async () => {
      state.calls.requestPermission += 1
      state.permission = state.requestResult

      return state.permission
    },
    getToken: async () => {
      state.calls.getToken += 1

      return state.token
    },
    unregister: async () => {
      state.calls.unregister += 1
    },
    getPublicKey: async () => state.publicKey,
    onTokenChange: (listener) => {
      tokenListeners.add(listener)

      return () => {
        tokenListeners.delete(listener)
      }
    },
    getLastResponse: () => state.lastResponse,
    clearLastResponse: () => {
      state.calls.clearLastResponse += 1
      state.lastResponse = null
    },
    onResponse: (listener) => {
      responseListeners.add(listener)

      return () => {
        responseListeners.delete(listener)
      }
    },
    getPresented: async () => [...state.presented],
    dismiss: async (identifier) => {
      state.dismissed.push(identifier)
      state.presented = state.presented.filter((each) => each.identifier !== identifier)
    },
    openSettings: async () => {
      state.calls.openSettings += 1
    },
    suppressForeground: () => {
      state.calls.suppressForeground += 1
    },
  }

  return {
    driver,
    state,
    emitToken: (token: string) => {
      state.token = token

      for (const listener of tokenListeners) listener(token)
    },
    emitResponse: (response: PushResponse) => {
      for (const listener of responseListeners) listener(response)
    },
  }
}

afterEach(async () => {
  changePreferences({ notifications: false, notificationsPrompted: false })
  vi.restoreAllMocks()
  await closeMounted()
})

describe("phone notifications", () => {
  it("is switched off by default: shows neither card nor switch, asks no permission, and registers nothing", async () => {
    expect(NOTIFICATIONS_OFFERED).toBe(false)

    const registered: PushRegistrationRequest[] = []
    const fake = makeDriver({ permission: "granted" })

    const app = open(
      {
        setPush: async (request) => {
          registered.push(request)
        },
      },
      undefined,
      undefined,
      { driver: fake.driver },
    )

    const attention = app.show(<AttentionScreen />)

    await screen.findByText("Approve the web UI spec?")
    expect(screen.queryByTestId("notifications-card")).toBeNull()
    attention.unmount()

    app.show(<SettingsScreen />)
    await screen.findByText("Appearance")
    expect(screen.queryByTestId("notifications-row")).toBeNull()
    expect(fake.state.calls).toEqual({
      getPermission: 0,
      requestPermission: 0,
      getToken: 0,
      unregister: 0,
      clearLastResponse: 0,
      openSettings: 0,
      suppressForeground: 0,
    })
    expect(registered).toEqual([])
  })

  it("shows the Attention card once, dismisses it on Not now, and turns on and registers on Turn on", async () => {
    const user = userEvent.setup()
    const registered: PushRegistrationRequest[] = []
    const fake = makeDriver({ permission: "undetermined", requestResult: "granted" })

    const app = open(
      {
        setPush: async (request) => {
          registered.push(request)
        },
      },
      undefined,
      undefined,
      { offered: true, driver: fake.driver },
    )

    const first = app.show(<AttentionScreen />)
    const card = await screen.findByTestId("notifications-card")

    within(card).getByText("Ring when an agent needs you")
    await user.click(within(card).getByRole("button", { name: "Not now" }))
    expect(screen.queryByTestId("notifications-card")).toBeNull()
    expect(fake.state.calls.requestPermission).toBe(0)
    expect(registered).toEqual([])
    first.unmount()

    const reopened = app.show(<AttentionScreen />)

    await screen.findByText("Approve the web UI spec?")
    expect(screen.queryByTestId("notifications-card")).toBeNull()
    reopened.unmount()

    changePreferences({ notificationsPrompted: false })

    app.show(<AttentionScreen />)
    const again = await screen.findByTestId("notifications-card")

    await user.click(within(again).getByRole("button", { name: "Turn on" }))
    await waitFor(() => expect(screen.queryByTestId("notifications-card")).toBeNull())
    expect(fake.state.calls.requestPermission).toBe(1)
    expect(fake.state.calls.suppressForeground).toBeGreaterThan(0)

    await waitFor(() =>
      expect(registered.map((each) => each.environmentId).sort()).toEqual([DEMO_MACHINE, DEMO_SERVER]),
    )
    expect(registered).toEqual(
      expect.arrayContaining([
        { environmentId: DEMO_MACHINE, deviceId: DEMO_DEVICE, token: "apns-token-1", publicKey: PUBLIC_KEY },
        { environmentId: DEMO_SERVER, deviceId: DEMO_DEVICE, token: "apns-token-1", publicKey: PUBLIC_KEY },
      ]),
    )
  })

  it("toggles in Settings, re-registers on reconnection and token change, and removes and unregisters when turned off", async () => {
    const user = userEvent.setup()
    const registered: PushRegistrationRequest[] = []
    const removed: PushRemovalRequest[] = []
    const fake = makeDriver({ permission: "undetermined", requestResult: "granted" })

    const app = open(
      {
        setPush: async (request) => {
          registered.push(request)
        },
        removePush: async (request) => {
          removed.push(request)
        },
      },
      undefined,
      undefined,
      { offered: true, driver: fake.driver },
    )

    app.show(<SettingsScreen />)
    await screen.findByText("Notifications")
    expect(screen.getByText("One switch for all directly connected environments.")).toBeTruthy()

    const toggle = screen.getByLabelText("Ring when an agent needs you")

    await user.click(toggle)
    await waitFor(() => expect(registered).toHaveLength(2))

    fake.state.token = "apns-token-2"
    act(() => app.push(DEMO_MACHINE, { type: "server.connected", data: { stream: "demo" } }))
    await waitFor(() =>
      expect(registered).toContainEqual({
        environmentId: DEMO_MACHINE,
        deviceId: DEMO_DEVICE,
        token: "apns-token-2",
        publicKey: PUBLIC_KEY,
      }),
    )

    act(() => fake.emitToken("apns-token-3"))
    await waitFor(() =>
      expect(registered.flatMap((each) => (each.token === "apns-token-3" ? [each.environmentId] : [])).sort()).toEqual([
        DEMO_MACHINE,
        DEMO_SERVER,
      ]),
    )

    await user.click(screen.getByLabelText("Ring when an agent needs you"))
    await waitFor(() => expect(fake.state.calls.unregister).toBe(1))
    expect(removed.map((each) => each.environmentId).sort()).toEqual([DEMO_MACHINE, DEMO_SERVER])
    expect(removed.every((each) => each.deviceId === DEMO_DEVICE)).toBe(true)
  })

  it("explains iOS refusal in Settings, opens iPhone Settings, and updates when permission is later granted", async () => {
    const user = userEvent.setup()
    const fake = makeDriver({ permission: "undetermined", requestResult: "denied" })
    const appStateListeners = new Set<(next: AppStateStatus) => void>()
    let appState: AppStateStatus = "active"

    vi.spyOn(AppState, "currentState", "get").mockImplementation(() => appState)
    vi.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      appStateListeners.add(listener)

      return { remove: () => void appStateListeners.delete(listener) }
    })

    const app = open(undefined, undefined, undefined, { offered: true, driver: fake.driver })

    app.show(<SettingsScreen />)
    await screen.findByTestId("notifications-row")
    await user.click(screen.getByLabelText("Ring when an agent needs you"))

    await screen.findByText("Off in iPhone Settings")
    await user.click(await screen.findByTestId("open-notification-settings"))
    expect(fake.state.calls.openSettings).toBe(1)

    await user.click(screen.getByLabelText("Ring when an agent needs you"))
    expect(fake.state.calls.openSettings).toBe(2)

    fake.state.permission = "granted"
    act(() => {
      appState = "background"

      for (const listener of appStateListeners) listener("background")
    })
    act(() => {
      appState = "active"

      for (const listener of appStateListeners) listener("active")
    })

    await waitFor(() => expect(screen.queryByText("Off in iPhone Settings")).toBeNull())
    expect(screen.queryByTestId("open-notification-settings")).toBeNull()
  })

  it("labels an environment that needs a newer Vibest and one seen only through another", async () => {
    changePreferences({ notifications: true, notificationsPrompted: true })

    let serverUpgraded = false
    const registered: string[] = []
    const fake = makeDriver({ permission: "granted" })

    const app = open(
      {
        setPush: async ({ environmentId }) => {
          registered.push(environmentId)

          if (environmentId === DEMO_SERVER && !serverUpgraded)
            throw new EndpointNotFound({ method: "PUT", path: `/api/device/${DEMO_DEVICE}/push` })
        },
      },
      undefined,
      undefined,
      { offered: true, driver: fake.driver },
    )

    const settings = app.show(<SettingsScreen />)

    await screen.findByText("Needs a newer Vibest for notifications")

    const [mini, server] = app.fleet.members
    const miniState = mini!.live.getSnapshot()
    const serverEnv = app.fleet.getSnapshot().environments.find((each) => each.environmentId === DEMO_SERVER)!

    act(() => {
      mini!.live.set({ ...miniState, environments: [...miniState.environments, serverEnv] })
      server!.live.signedOut()
    })

    await screen.findByText(
      "Phone signed out, connected through another environment · Connect it directly to be notified",
    )
    settings.unmount()

    const throughRegistered: string[] = []

    const throughOnly = open(
      {
        setPush: async ({ environmentId }) => {
          throughRegistered.push(environmentId)
        },
      },
      DEMO_MACHINE,
      undefined,
      { offered: true, driver: fake.driver },
    )

    const throughSettings = throughOnly.show(<SettingsScreen />)

    await screen.findByText("Mac mini")

    const [onlyMini] = throughOnly.fleet.members
    const onlyMiniState = onlyMini!.live.getSnapshot()

    act(() => {
      onlyMini!.live.set({ ...onlyMiniState, environments: [...onlyMiniState.environments, serverEnv] })
    })

    await screen.findByText("Through another environment · Connect it directly to be notified")
    expect(throughRegistered).not.toContain(DEMO_SERVER)
    throughSettings.unmount()

    const computer = app.show(<ComputerScreen environmentId={DEMO_SERVER} />)

    await screen.findByText("Connect it directly to be notified")
    computer.unmount()

    const directOnly = open(
      {
        setPush: async ({ environmentId }) => {
          if (environmentId === DEMO_MACHINE)
            throw new EndpointNotFound({ method: "PUT", path: `/api/device/${DEMO_DEVICE}/push` })
        },
      },
      DEMO_MACHINE,
      undefined,
      { offered: true, driver: fake.driver },
    )

    directOnly.show(<ComputerScreen environmentId={DEMO_MACHINE} />)
    await screen.findByText("Needs a newer Vibest for notifications")
    cleanup()

    serverUpgraded = false

    const upgraded = open(
      {
        setPush: async ({ environmentId }) => {
          if (environmentId === DEMO_MACHINE && !serverUpgraded)
            throw new EndpointNotFound({ method: "PUT", path: `/api/device/${DEMO_DEVICE}/push` })
        },
      },
      DEMO_MACHINE,
      undefined,
      { offered: true, driver: fake.driver },
    )

    upgraded.show(<SettingsScreen />)
    await screen.findByText("Needs a newer Vibest for notifications")

    serverUpgraded = true
    act(() => upgraded.push(DEMO_MACHINE, { type: "server.connected", data: { stream: "demo" } }))
    await waitFor(() => expect(screen.queryByText("Needs a newer Vibest for notifications")).toBeNull())
    expect(registered).toContain(DEMO_MACHINE)
  })

  it("opens the asked item, session, or Attention when a notification is tapped", async () => {
    expect(pushHrefOf({ environmentId: DEMO_MACHINE, projectId: DEMO.vibest, attentionId: DEMO.ask })).toBe(
      `/ask/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.ask}`,
    )
    expect(pushHrefOf({ environmentId: DEMO_SERVER, projectId: DEMO.infra, sessionId: DEMO.backups })).toBe(
      `/agent/${DEMO_SERVER}/${DEMO.infra}/${DEMO.backups}`,
    )
    expect(pushHrefOf({ environmentId: DEMO_MACHINE })).toBe("/attention")
    expect(pushHrefOf(null)).toBe("/attention")

    const fake = makeDriver({
      permission: "granted",
      lastResponse: {
        identifier: "notif-cold",
        data: { environmentId: DEMO_MACHINE, projectId: DEMO.vibest, attentionId: DEMO.ask },
      },
    })

    const app = open(undefined, undefined, undefined, { offered: true, driver: fake.driver })

    app.show(<NotificationOpener />)
    await waitFor(() => expect(app.pushed).toEqual([`/ask/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.ask}`]))
    expect(fake.state.calls.clearLastResponse).toBe(1)

    act(() =>
      fake.emitResponse({
        identifier: "notif-session",
        data: { environmentId: DEMO_SERVER, projectId: DEMO.infra, sessionId: DEMO.backups },
      }),
    )
    expect(app.pushed).toEqual([
      `/ask/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.ask}`,
      `/agent/${DEMO_SERVER}/${DEMO.infra}/${DEMO.backups}`,
    ])

    act(() =>
      fake.emitResponse({
        identifier: "notif-many",
        data: { environmentId: DEMO_MACHINE },
      }),
    )
    expect(app.pushed.at(-1)).toBe("/attention")
  })

  it("clears delivered notifications for closed items when opened while keeping open and offline ones", async () => {
    changePreferences({ notifications: true, notificationsPrompted: true })

    const fake = makeDriver({
      permission: "granted",
      presented: [
        {
          identifier: "open-ask",
          data: { environmentId: DEMO_MACHINE, projectId: DEMO.vibest, attentionId: DEMO.ask },
        },
        {
          identifier: "closed-ask",
          data: { environmentId: DEMO_MACHINE, projectId: DEMO.vibest, attentionId: "att_answered_elsewhere" },
        },
        {
          identifier: "open-session",
          data: { environmentId: DEMO_MACHINE, projectId: DEMO.vibest, sessionId: DEMO.specWriter },
        },
        {
          identifier: "closed-session",
          data: { environmentId: DEMO_SERVER, projectId: DEMO.vibestOnServer, sessionId: DEMO.bench },
        },
        {
          identifier: "offline-ask",
          data: { environmentId: DEMO_LAPTOP, projectId: DEMO.notes, attentionId: "att_sleeping" },
        },
        {
          identifier: "grouped-open",
          data: { environmentId: DEMO_MACHINE },
        },
      ],
    })

    const app = open(undefined, undefined, undefined, { offered: true, driver: fake.driver })

    app.show(<AttentionScreen />)
    await screen.findByText("Approve the web UI spec?")

    await waitFor(() => expect([...fake.state.dismissed].sort()).toEqual(["closed-ask", "closed-session"]))
    expect(fake.state.presented.map((each) => each.identifier).sort()).toEqual([
      "grouped-open",
      "offline-ask",
      "open-ask",
      "open-session",
    ])
  })
})
