import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { AddDeviceRequest, RemoveDeviceRequest } from "@vibest/app-api/api"
import { DeviceAddUnsupported } from "@vibest/app-api/connection-problem"
import { DEMO_COMPUTERS, DEMO_LAPTOP, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { type Computer, PIPE_BASE } from "@vibest/app-api/pairing"
import { Id as EnvironmentId } from "@vibest/schema/environment-id"
import { Alert } from "react-native"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import ConnectRoute from "../app/connect.tsx"
import { Connect } from "../src/connect.tsx"
import type { ComputerStore } from "../src/credentials.ts"
import { isBringingOver } from "../src/devices/bring-over.tsx"
import { LOOK_AGAIN_MS, YOUR_DEVICES_OFFERED } from "../src/devices/context.tsx"
import { RING_PAYLOAD } from "../src/devices/protocol.ts"
import { type DevicesBridge, type DevicesPersistence, DevicesStore } from "../src/devices/store.ts"
import { closedNotificationIds, NotificationOpener, pushHrefOf } from "../src/notifications.tsx"
import { changePreferences } from "../src/preferences.ts"
import type { PermissionState, PushDriver } from "../src/push-driver.ts"
import { DevicesScreen } from "../src/screens/devices.tsx"
import { SettingsScreen } from "../src/screens/settings.tsx"
import { closeMounted, open } from "./harness.tsx"
import { makeDriver, makeMailbox } from "./mailbox.ts"

const TOKEN = "a3".repeat(32)

const NEW_TOKEN = "b4".repeat(32)

const LATER_TOKEN = "c5".repeat(32)

const SOON = { timeout: 15_000 }

const quietPush: PushDriver = {
  getPermission: async () => "granted",
  requestPermission: async () => "granted",
  getToken: async () => null,
  unregister: async () => undefined,
  getPublicKey: async () => null,
  onTokenChange: () => () => undefined,
  useLastResponse: () => null,
  clearLastResponse: () => undefined,
  getPresented: async () => [],
  dismiss: async () => undefined,
  openSettings: async () => undefined,
  suppressForeground: () => undefined,
}

const memoryPersistence = (): DevicesPersistence => {
  const box = { text: null as string | null }

  return {
    read: () => box.text,
    write: (text) => {
      box.text = text
    },
  }
}

const makeComputer = (id: string, name: string, deviceId: string, pubFill: string): Computer => ({
  id,
  name,
  url: PIPE_BASE,
  token: "",
  deviceId,
  peer: {
    publicKey: pubFill.repeat(32),
    relays: [`https://${name.toLowerCase().replaceAll(" ", "-")}.relay.example/`],
  },
})

const studio = makeComputer(
  "11111111-1111-4111-8111-111111111111",
  "studio",
  "00000000-0000-4000-8000-000000000011",
  "ab",
)

const laptop = makeComputer(
  "22222222-2222-4222-8222-222222222222",
  "MacBook Pro",
  "00000000-0000-4000-8000-000000000022",
  "cd",
)

const oldBox = makeComputer(
  "33333333-3333-4333-8333-333333333333",
  "old-box",
  "00000000-0000-4000-8000-000000000033",
  "ef",
)

const desktop = makeComputer(
  "44444444-4444-4444-8444-444444444444",
  "Mac mini",
  "00000000-0000-4000-8000-000000000044",
  "12",
)

const buildServer = makeComputer(
  "55555555-5555-4555-8555-555555555555",
  "build server",
  "00000000-0000-4000-8000-000000000055",
  "34",
)

const nothingSaved: ComputerStore = {
  demoOnly: false,
  read: async () => [],
  add: async () => undefined,
  signedOut: async () => undefined,
  remove: async () => undefined,
}

const makePhone = (name: string, computers: Computer[] = []) => {
  const { driver, appleCalls, phoneId, linkKey, sealKey } = makeDriver(name)
  const persistence = memoryPersistence()
  const reached = new Set(computers.map(({ id }) => id))
  const old = new Set<string>()
  const added: AddDeviceRequest[] = []
  const removed: RemoveDeviceRequest[] = []

  const bridge: DevicesBridge = {
    listComputers: () => computers,
    isConnected: (id) => reached.has(id),
    addDevice: async (request) => {
      if (old.has(request.environmentId)) throw DeviceAddUnsupported.of(request.computerName)
      added.push(request)

      return {
        deviceId: EnvironmentId.make(`00000000-0000-4000-8000-${String(500 + added.length).padStart(12, "0")}`),
        environmentId: EnvironmentId.make(request.environmentId),
        name: request.computerName,
      }
    },
    removeDevice: async (request) => void removed.push(request),
    saveComputers: async (saved) => {
      for (const computer of saved) {
        const at = computers.findIndex(({ id }) => id === computer.id)

        if (at === -1) computers.push(computer)
        else computers[at] = computer
      }
    },
    getPushToken: () => TOKEN,
  }

  const start = () => new DevicesStore(driver, bridge, persistence)

  const phone = {
    id: phoneId,
    linkKey,
    sealKey,
    driver,
    appleCalls,
    persistence,
    store: start(),
    restart: () => {
      phone.store = start()
    },
    computers,
    reached,
    old,
    added,
    removed,
  }

  return phone
}

type TestPhone = ReturnType<typeof makePhone>

const pairingWith = ({ store }: TestPhone, other: TestPhone) =>
  store.getSnapshot().pairings.find(({ peerPhoneId }) => peerPhoneId === other.id)

const compareNumbers = async (asked: TestPhone, asking: TestPhone): Promise<readonly [string, string]> => {
  for (const each of [asked, asking, asked, asking]) await each.store.sync()

  const [one, other] = [pairingWith(asked, asking), pairingWith(asking, asked)]

  expect(one?.code).toMatch(/^\d{3} \d{3}$/)
  expect(other?.code).toBe(one?.code)

  return [one!.pairId, other!.pairId]
}

const letIn = async (asked: TestPhone, asking: TestPhone) => {
  const [onAsked, onAsking] = await compareNumbers(asked, asking)

  await asked.store.trust(onAsked)
  await asking.store.trust(onAsking)
}

const ids = (computers: readonly Computer[]) => computers.map(({ id }) => id)

const mailbox = makeMailbox()

beforeEach(() => {
  mailbox.reset()
  vi.stubGlobal("fetch", mailbox.fetch)
})

afterEach(async () => {
  changePreferences({ notifications: false, notificationsRegistered: [] })
  vi.restoreAllMocks()
  await closeMounted()
  vi.unstubAllGlobals()
})

describe("your devices", () => {
  it("is switched off by default, also in the demo: no row, no button, no page, and nothing looks again", async () => {
    expect(YOUR_DEVICES_OFFERED).toBe(false)

    const timers = vi.spyOn(globalThis, "setInterval")

    const app = open()
    const settings = app.show(<SettingsScreen />)

    await screen.findByText("Appearance")
    expect(screen.queryByTestId("your-devices-row")).toBeNull()
    settings.unmount()

    const page = app.show(<DevicesScreen />)

    await screen.findByText("Your devices is not available here.")
    page.unmount()

    app.show(<Connect onConnected={() => undefined} store={nothingSaved} />)
    await screen.findByText("Scan the code")
    expect(screen.queryByText("Already use Vibest on another phone?")).toBeNull()
    expect(screen.queryByTestId("connect-apple-sign-in")).toBeNull()
    expect(timers.mock.calls.filter(([, ms]) => ms === LOOK_AGAIN_MS)).toEqual([])
  })

  it("lets a new phone in to the computers, and tells it about those that were off, too old or added later", async () => {
    const iphone = makePhone("iPhone", [studio, laptop, desktop, oldBox])
    const ipad = makePhone("iPad")

    for (const { id } of [laptop, desktop, oldBox]) iphone.reached.delete(id)
    iphone.old.add(oldBox.id)

    expect(await iphone.store.signIn(true)).toBe(true)
    expect(await ipad.store.signIn(false)).toBe(true)
    expect(iphone.appleCalls).toEqual([{ nonce: iphone.id, requestEmail: true }])
    expect(ipad.appleCalls).toEqual([{ nonce: ipad.id, requestEmail: false }])
    expect(mailbox.rings).toEqual([await ipad.driver.native.sealRing(RING_PAYLOAD, iphone.sealKey)])

    const [onIphone, onIpad] = await compareNumbers(iphone, ipad)

    await iphone.store.trust(onIphone)
    expect(iphone.added).toEqual([
      { environmentId: studio.id, computerName: "studio", publicKey: ipad.linkKey, name: "iPad" },
    ])

    await ipad.store.sync()
    expect(ipad.computers).toEqual([])

    await ipad.store.trust(onIpad)
    expect(ids(ipad.computers)).toEqual([studio.id])
    expect(ipad.store.getSnapshot().trusted[iphone.id]).toMatchObject({
      computers: { [studio.id]: { deviceId: studio.deviceId, name: "studio" } },
      theirPending: ["MacBook Pro", "Mac mini", "old-box"],
      waiting: false,
    })

    for (const { id } of [laptop, desktop, oldBox]) iphone.reached.add(id)
    await Promise.all([laptop, desktop, oldBox].map(({ id }) => iphone.store.onComputerConnected(id)))
    expect(iphone.store.getSnapshot().trusted[ipad.id]).toMatchObject({ pending: [], tooOld: [{ name: "old-box" }] })
    await ipad.store.sync()
    expect(ipad.store.getSnapshot().trusted[iphone.id]).toMatchObject({ theirPending: [], theirTooOld: ["old-box"] })

    iphone.computers.push(buildServer)
    iphone.store.shareComputer(buildServer)
    iphone.reached.add(buildServer.id)
    await iphone.store.onComputerConnected(buildServer.id)

    await ipad.store.sync()
    expect(ids(ipad.computers).sort()).toEqual(ids([studio, laptop, desktop, buildServer]).sort())

    ipad.reached.add(studio.id)
    await ipad.store.removeDevice(iphone.id)
    expect(ipad.removed).toEqual([{ environmentId: studio.id, deviceId: studio.deviceId }])
    expect(ipad.store.getSnapshot().removal).toMatchObject({ deviceName: "iPhone", from: ["studio"] })
    expect([...ipad.store.getSnapshot().removal!.missed].sort()).toEqual(["Mac mini", "MacBook Pro", "build server"])
    expect([...mailbox.phones.keys()]).toEqual([ipad.id])

    await iphone.store.sync()
    expect(iphone.store.getSnapshot().account).toBeNull()
    expect(iphone.computers).toHaveLength(5)
  })

  it("asks again only on a press, and a phone that waits still waits after a restart", async () => {
    const ipad = makePhone("iPad")
    const iphone = makePhone("iPhone", [studio])
    const waits = () => isBringingOver(ipad.store.getSnapshot())

    iphone.reached.clear()
    await ipad.store.signIn(false)
    ipad.restart()
    expect(waits()).toBe(true)

    await iphone.store.signIn(false)
    const [onIpad] = await compareNumbers(ipad, iphone)

    ipad.store.reject(onIpad)
    ipad.restart()
    await ipad.store.sync()
    await iphone.store.sync()
    expect(waits()).toBe(false)
    expect(iphone.store.getSnapshot().pairings.map(({ pairId }) => pairId)).toEqual([onIpad])

    await ipad.store.askAgain()
    const [onIphone, again] = await compareNumbers(iphone, ipad)

    expect(iphone.store.getSnapshot().pairings).toHaveLength(1)
    iphone.store.reject(onIphone)
    await ipad.store.trust(again)
    expect(waits()).toBe(true)

    await ipad.store.askAgain()
    await letIn(iphone, ipad)
    expect(ipad.store.getSnapshot().trusted[iphone.id]).toMatchObject({ theirPending: ["studio"], waiting: false })
    ipad.restart()
    expect(waits()).toBe(true)

    iphone.reached.add(studio.id)
    await iphone.store.sync()
    await ipad.store.sync()
    expect(ids(ipad.computers)).toEqual([studio.id])
    expect(waits()).toBe(false)
  })

  it("keeps what could not be sent, and sends it once the service answers again", async () => {
    const iphone = makePhone("iPhone", [studio])
    const ipad = makePhone("iPad")

    await iphone.store.signIn(false)
    await ipad.store.signIn(false)
    ipad.store.reject(pairingWith(ipad, iphone)!.pairId)

    mailbox.state.down = true
    await ipad.store.askAgain()
    expect(ipad.store.getSnapshot().serviceError).toBe("Couldn't reach the account service.")
    mailbox.state.down = false
    await ipad.store.sync()

    const [onIphone, onIpad] = await compareNumbers(iphone, ipad)

    mailbox.state.down = true
    await iphone.store.trust(onIphone)
    expect(iphone.store.getSnapshot()).toMatchObject({
      serviceError: "Couldn't reach the account service.",
      trusted: { [ipad.id]: { computers: { [studio.id]: { name: "studio" } }, pending: [] } },
    })
    iphone.restart()
    mailbox.state.down = false
    await iphone.store.sync()
    await ipad.store.trust(onIpad)
    expect(ids(ipad.computers)).toEqual([studio.id])
  })

  it("sends nothing of a request that was cancelled or replaced before it could be sent", async () => {
    const iphone = makePhone("iPhone", [studio])
    const ipad = makePhone("iPad")

    await iphone.store.signIn(false)
    mailbox.state.lettersDown = true
    await ipad.store.signIn(false)
    ipad.store.reject(pairingWith(ipad, iphone)!.pairId)
    mailbox.state.lettersDown = false
    await ipad.store.sync()
    expect(mailbox.inbox.get(iphone.id)).toBeUndefined()
    expect(mailbox.rings).toEqual([])

    await ipad.store.askAgain()
    mailbox.state.lettersDown = true
    await iphone.store.sync()
    ipad.store.reject(pairingWith(ipad, iphone)!.pairId)
    mailbox.state.lettersDown = false
    await ipad.store.askAgain()
    await iphone.store.sync()
    expect(mailbox.inbox.get(ipad.id)).toHaveLength(1)

    await letIn(iphone, ipad)
    expect(ids(ipad.computers)).toEqual([studio.id])
  })

  it("ignores the letters of a stranger, and computers in a letter nobody signed", async () => {
    const iphone = makePhone("iPhone", [studio])
    const ipad = makePhone("iPad")
    const stranger = makeDriver("Stranger").driver.native

    const evil = JSON.stringify({
      type: "computers",
      name: "iPhone",
      computers: [
        {
          environmentId: laptop.id,
          deviceId: laptop.deviceId,
          senderDeviceId: laptop.deviceId,
          name: "evil",
          publicKey: "ff".repeat(32),
          relays: ["https://evil.example/"],
        },
      ],
    })

    const send = async () => {
      for (const seal of [stranger.sealAuthLetter, stranger.sealBaseLetter])
        mailbox.inbox.set(ipad.id, [...(mailbox.inbox.get(ipad.id) ?? []), await seal(evil, ipad.sealKey)])
    }

    await iphone.store.signIn(false)
    await ipad.store.signIn(false)
    await send()
    await letIn(iphone, ipad)
    await send()
    await ipad.store.sync()
    expect(ids(ipad.computers)).toEqual([studio.id])
  })

  it("keeps the computers when the person signs out or deletes the account, and stays signed in while the service is down", async () => {
    const { store, computers } = makePhone("iPhone", [studio])

    await store.signIn(false)
    mailbox.state.down = true
    await store.signOut()
    expect(store.getSnapshot()).toMatchObject({ serviceError: "Couldn't reach the account service." })
    expect(store.getSnapshot().account).not.toBeNull()

    mailbox.state.down = false
    await store.signOut()
    expect(store.getSnapshot()).toMatchObject({ account: null, serviceError: null })
    expect(mailbox.phones.size).toBe(0)

    await store.signIn(false)
    await store.deleteAccount()
    expect(store.getSnapshot().account).toBeNull()
    expect(mailbox.phones.size).toBe(0)
    expect(ids(computers)).toEqual([studio.id])
  })

  it("leads two phones side by side from the sign-in to the computers, and removes one again", async () => {
    const user = userEvent.setup()
    const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined)
    const { driver: iphone, appleCalls } = makeDriver("iPhone")
    const { driver: ipad } = makeDriver("iPad")

    const first = open(undefined, undefined, undefined, undefined, {
      driver: iphone,
      persistence: memoryPersistence(),
      computers: DEMO_COMPUTERS.map((each) => ({ ...each, peer: studio.peer })),
    })

    const settings = first.show(<SettingsScreen />)

    await user.click(await screen.findByTestId("your-devices-row"))
    expect(first.pushed).toEqual(["/devices"])
    settings.unmount()

    const onIphone = within(first.show(<DevicesScreen />).container)

    await onIphone.findByText(/gets your computers with one Allow/)
    await user.click(onIphone.getByTestId("news-tick"))
    await user.click(onIphone.getByTestId("apple-sign-in"))
    await onIphone.findByText("This device", {}, SOON)
    expect(appleCalls).toMatchObject([{ requestEmail: true }])

    const second = open(undefined, undefined, undefined, undefined, {
      driver: ipad,
      persistence: memoryPersistence(),
      computers: [],
    })

    const onIpad = within(second.show(<ConnectRoute />).container)

    await onIpad.findByText("Already use Vibest on another phone?")
    mailbox.state.down = true
    await user.click(onIpad.getByTestId("connect-apple-sign-in"))
    await onIpad.findByText("Couldn't reach the account service.", {}, SOON)
    mailbox.state.down = false
    await user.click(onIpad.getByRole("button", { name: "Try again" }))
    await onIpad.findByText("Open Vibest on your iPhone", {}, SOON)

    for (const name of ["Cancel", "Your devices"]) expect(onIpad.getByRole("button", { name })).toBeTruthy()

    const code = (await onIphone.findByTestId("pairing-code", {}, SOON)).textContent

    expect(onIphone.getByText("iPad wants your computers")).toBeTruthy()
    expect((await onIpad.findByTestId("pairing-code", {}, SOON)).textContent).toBe(code)
    expect(onIpad.getByText("Computers you add here later go to iPhone too.")).toBeTruthy()
    await user.click(onIphone.getByRole("button", { name: "Allow" }))
    await user.click(onIpad.getByRole("button", { name: "Same number" }))

    await waitFor(() => expect(second.pushed).toEqual(["/"]), SOON)
    expect([...second.saved.keys()]).toEqual([DEMO_MACHINE, DEMO_SERVER])
    await onIphone.findByText("MacBook Pro is off. iPad gets it when this device next reaches it.", {}, SOON)
    await onIpad.findByText("MacBook Pro is off. This device gets it when iPhone next reaches it.", {}, SOON)

    await user.click(onIphone.getByRole("button", { name: "Remove iPad" }))
    expect(alert.mock.lastCall?.[1]).toContain("removed from Mac mini and Build server.")
    alert.mock.lastCall?.[2]?.find(({ text }) => text === "Remove")?.onPress?.()
    await onIphone.findByText("iPad was removed from Mac mini and Build server.", {}, SOON)
    expect(mailbox.phones.size).toBe(1)

    for (const name of ["Sign out", "Delete account"]) {
      await user.click(onIphone.getByRole("button", { name }))
      expect(alert.mock.lastCall?.[1]).toContain("computers and notifications on this device stay")
    }
  }, 60_000)

  it("leaves Connect once when all computers come at once, after a no and another try, whoever signed in first", async () => {
    const user = userEvent.setup()

    const ipad = open(undefined, undefined, undefined, undefined, {
      driver: makeDriver("iPad").driver,
      persistence: memoryPersistence(),
      computers: [],
    })

    const onIpad = within(ipad.show(<ConnectRoute />).container)

    await user.click(await onIpad.findByTestId("connect-apple-sign-in"))
    await onIpad.findByText("Sign in on your other device too", {}, SOON)
    await user.click(onIpad.getByRole("button", { name: "Scan a code instead" }))
    expect(onIpad.queryByRole("button", { name: "Ask again" })).toBeNull()
    await user.click(onIpad.getByRole("button", { name: "Wait for your other device" }))
    await onIpad.findByText("Sign in on your other device too")

    const iphone = open(undefined, DEMO_MACHINE, undefined, undefined, {
      driver: makeDriver("iPhone").driver,
      persistence: memoryPersistence(),
      computers: DEMO_COMPUTERS.slice(0, 1).map((each) => ({ ...each, peer: studio.peer })),
    })

    const onIphone = within(iphone.show(<DevicesScreen />).container)

    await user.click(await onIphone.findByTestId("apple-sign-in"))
    await user.click(await onIpad.findByRole("button", { name: "Not the same" }, SOON))
    await user.click(await onIpad.findByRole("button", { name: "Ask again" }))
    await user.click(await onIpad.findByRole("button", { name: "Same number" }, SOON))
    await onIphone.findByText(/It then gets your computers, and those you add later\./, {}, SOON)
    await user.click(onIphone.getByRole("button", { name: "Allow" }))

    await waitFor(() => expect(ipad.pushed).toEqual(["/"]), SOON)
    expect([...ipad.saved.keys()]).toEqual([DEMO_MACHINE])
    expect(ipad.refreshes.count).toBe(1)
    expect(onIpad.queryByText("Scan the code")).toBeNull()
  }, 60_000)

  it("tells the account service the token while every computer is off, and clears none while the permission is unknown", async () => {
    const phone = makePhone("iPhone")
    const heard = new Set<(token: string) => void>()
    const permission = Promise.withResolvers<PermissionState>()

    await phone.store.signIn(false)
    changePreferences({ notifications: true })
    open(
      undefined,
      DEMO_LAPTOP,
      undefined,
      {
        offered: true,
        driver: {
          ...quietPush,
          getPermission: () => permission.promise,
          getToken: async () => NEW_TOKEN,
          getPublicKey: async () => "key",
          onTokenChange: (listener) => {
            heard.add(listener)

            return () => void heard.delete(listener)
          },
        },
      },
      { driver: phone.driver, persistence: phone.persistence },
    ).show(<DevicesScreen />)
    await screen.findByText("This device")
    await act(async () => permission.resolve("granted"))
    await waitFor(() => expect(mailbox.tokens).toEqual([TOKEN, NEW_TOKEN]), SOON)
    act(() => heard.forEach((listener) => listener(LATER_TOKEN)))
    await waitFor(() => expect(mailbox.tokens).toEqual([TOKEN, NEW_TOKEN, LATER_TOKEN]), SOON)
  })

  it("shows the way of the demo without a service, and says what Remove did", async () => {
    const user = userEvent.setup()
    const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined)

    const remove = async (name: string) => {
      await user.click(screen.getByRole("button", { name: `Remove ${name}` }))
      act(() => alert.mock.lastCall?.[2]?.find(({ text }) => text === "Remove")?.onPress?.())
    }

    const demo = open(undefined, undefined, undefined, undefined, {})
    const page = demo.show(<DevicesScreen />)

    await user.click(await screen.findByTestId("apple-sign-in"))
    await user.click(await screen.findByRole("button", { name: "Don't allow" }))
    await user.click(screen.getByRole("button", { name: "Ask again" }))
    await user.click(await screen.findByRole("button", { name: "Allow" }))
    await screen.findByText("MacBook Pro is off. iPad gets it when this device next reaches it.")
    await remove("iPad")
    await screen.findByText("iPad was removed from Mac mini and Build server.")
    page.unmount()

    demo.show(<DevicesScreen />)
    await user.click(await screen.findByTestId("apple-sign-in"))
    await user.click(await screen.findByRole("button", { name: "Don't allow" }))
    await remove("Another device")
    expect(alert.mock.lastCall?.[1]).toContain("does not know which computers")
    await screen.findByText("Another device was only signed out of your account.")
  })

  it("routes a devices notification to /devices and never auto-dismisses it with Attention clearing", async () => {
    expect(pushHrefOf({ screen: "devices" })).toBe("/devices")
    expect(
      closedNotificationIds(
        [{ identifier: "devices-notif", data: { screen: "devices" } }],
        new Set(["env-1"]),
        true,
        [],
        [],
      ),
    ).toEqual([])

    const fakeDriver: PushDriver = {
      ...quietPush,
      useLastResponse: () => ({ identifier: "ring-1", data: { screen: "devices" } }),
    }

    const app = open(undefined, undefined, undefined, { offered: false, driver: fakeDriver })

    app.show(<NotificationOpener offered />)
    await waitFor(() => expect(app.pushed).toEqual(["/devices"]))
  })
})
