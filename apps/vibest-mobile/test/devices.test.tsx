import fs from "node:fs"
import path from "node:path"

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { AddDeviceRequest, RemoveDeviceRequest } from "@vibest/app-api/api"
import { DeviceAddUnsupported } from "@vibest/app-api/connection-problem"
import { DEMO_COMPUTERS, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { type Computer, PIPE_BASE } from "@vibest/app-api/pairing"
import { Id as EnvironmentId } from "@vibest/schema/environment-id"
import { Alert } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { Connect } from "../src/connect.tsx"
import type { ComputerStore } from "../src/credentials.ts"
import { YOUR_DEVICES_OFFERED } from "../src/devices/context.tsx"
import { RING_PAYLOAD } from "../src/devices/protocol.ts"
import { type DevicesBridge, type DevicesPersistence, DevicesStore } from "../src/devices/store.ts"
import { closedNotificationIds, NotificationOpener, pushHrefOf } from "../src/notifications.tsx"
import type { PushDriver } from "../src/push-driver.ts"
import { DevicesScreen } from "../src/screens/devices.tsx"
import { SettingsScreen } from "../src/screens/settings.tsx"
import { startLoopbackAccountServer } from "./account-server.ts"
import { createWebCryptoDevicesDriver } from "./devices-crypto-web.ts"
import { closeMounted, open } from "./harness.tsx"

interface YourDevicesFixture {
  readonly newDevice: {
    readonly name: string
    readonly linkPrivateKey: string
    readonly linkKey: string
    readonly phoneId: string
    readonly sealPrivateKey: string
    readonly sealKey: string
    readonly nonce: string
    readonly commit: string
  }
  readonly existingDevice: {
    readonly name: string
    readonly linkPrivateKey: string
    readonly linkKey: string
    readonly phoneId: string
    readonly sealPrivateKey: string
    readonly sealKey: string
    readonly nonce: string
    readonly commit: string
  }
  readonly pairing: {
    readonly pairId: string
    readonly formatted: string
  }
  readonly baseLetter: { readonly payload: Record<string, string>; readonly sealed: string }
  readonly authLetter: { readonly payload: { readonly type: string; readonly name: string }; readonly sealed: string }
  readonly ring: {
    readonly payload: { readonly title: string; readonly body: string; readonly screen: string }
    readonly sealed: string
  }
  readonly signedRequest: {
    readonly method: string
    readonly path: string
    readonly timestamp: number
    readonly body: string
    readonly authorization: string
  }
}

const readFixture = (): YourDevicesFixture =>
  JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, "../../../packages/core/fixtures/your-devices.json"), "utf8"),
  ) as YourDevicesFixture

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

type AccountServer = Awaited<ReturnType<typeof startLoopbackAccountServer>>

const makePhone = async (server: AccountServer, name: string, computers: Computer[] = []) => {
  const crypto = await createWebCryptoDevicesDriver({
    serviceUrl: server.url,
    deviceName: name,
    now: () => server.state.nowMs,
  })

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
    getPushToken: async () => "a3".repeat(32),
  }

  return {
    ...crypto,
    id: crypto.identity.phoneId,
    store: new DevicesStore(crypto.driver, bridge, memoryPersistence()),
    computers,
    reached,
    old,
    added,
    removed,
  }
}

type TestPhone = Awaited<ReturnType<typeof makePhone>>

const pairingWith = ({ store }: TestPhone, other: TestPhone) =>
  store.getSnapshot().pairings.find(({ peerPhoneId }) => peerPhoneId === other.id)

const compareNumbers = async (first: TestPhone, second: TestPhone): Promise<readonly [string, string]> => {
  for (const each of [first, second, first, second]) await each.store.sync()

  const [one, other] = [pairingWith(first, second), pairingWith(second, first)]

  expect(one?.code).toMatch(/^\d{3} \d{3}$/)
  expect(other?.code).toBe(one?.code)

  return [one!.pairId, other!.pairId]
}

const ids = (computers: readonly Computer[]) => computers.map(({ id }) => id)

const withServer = async (work: (server: AccountServer) => Promise<void>) => {
  const server = await startLoopbackAccountServer()

  try {
    await work(server)
  } finally {
    await server.close()
  }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await closeMounted()
})

describe("your devices", () => {
  it("is switched off by default and hidden on non-iOS platforms", async () => {
    expect(YOUR_DEVICES_OFFERED).toBe(false)

    const app = open()
    const settings = app.show(<SettingsScreen />)

    await screen.findByText("Appearance")
    expect(screen.queryByTestId("your-devices-row")).toBeNull()
    settings.unmount()

    app.show(<Connect onConnected={() => undefined} store={nothingSaved} />)
    await screen.findByText("Scan the code")
    expect(screen.queryByText("Already use Vibest on another phone?")).toBeNull()
    expect(screen.queryByTestId("connect-apple-sign-in")).toBeNull()
  })

  it("matches the shared your-devices.json fixture and verifies signed requests against the loopback service", async () => {
    const fixture = readFixture()
    const server = await startLoopbackAccountServer()

    try {
      server.state.nowMs = fixture.signedRequest.timestamp * 1000

      const newPhone = await createWebCryptoDevicesDriver({
        serviceUrl: server.url,
        deviceName: fixture.newDevice.name,
        linkPrivateKeyHex: fixture.newDevice.linkPrivateKey,
        sealPrivateKeyBase64: fixture.newDevice.sealPrivateKey,
        now: () => server.state.nowMs,
      })

      const existingPhone = await createWebCryptoDevicesDriver({
        serviceUrl: server.url,
        deviceName: fixture.existingDevice.name,
        linkPrivateKeyHex: fixture.existingDevice.linkPrivateKey,
        sealPrivateKeyBase64: fixture.existingDevice.sealPrivateKey,
        now: () => server.state.nowMs,
      })

      expect(newPhone.identity).toEqual({
        linkKey: fixture.newDevice.linkKey,
        phoneId: fixture.newDevice.phoneId,
        sealKey: fixture.newDevice.sealKey,
      })
      expect(existingPhone.identity).toEqual({
        linkKey: fixture.existingDevice.linkKey,
        phoneId: fixture.existingDevice.phoneId,
        sealKey: fixture.existingDevice.sealKey,
      })
      expect(
        await newPhone.driver.native.pairCommit(
          fixture.newDevice.linkKey,
          fixture.newDevice.sealKey,
          fixture.newDevice.nonce,
        ),
      ).toBe(fixture.newDevice.commit)
      expect(
        await existingPhone.driver.native.pairCommit(
          fixture.existingDevice.linkKey,
          fixture.existingDevice.sealKey,
          fixture.existingDevice.nonce,
        ),
      ).toBe(fixture.existingDevice.commit)
      expect(
        await newPhone.driver.native.pairCode(
          fixture.newDevice.linkKey,
          fixture.newDevice.sealKey,
          fixture.newDevice.nonce,
          fixture.existingDevice.linkKey,
          fixture.existingDevice.sealKey,
          fixture.existingDevice.nonce,
        ),
      ).toBe(fixture.pairing.formatted)
      expect(
        await newPhone.driver.native.signRequest(
          new Uint8Array(32),
          fixture.signedRequest.method,
          fixture.signedRequest.path,
          fixture.signedRequest.timestamp,
          fixture.signedRequest.body,
        ),
      ).toBe(fixture.signedRequest.authorization)

      expect(JSON.parse(await existingPhone.driver.native.openBaseLetter(fixture.baseLetter.sealed))).toEqual(
        fixture.baseLetter.payload,
      )

      const openedAuth = await newPhone.driver.native.openAuthLetter(fixture.authLetter.sealed, [
        fixture.existingDevice.sealKey,
      ])

      expect(openedAuth?.senderSealKey).toBe(fixture.existingDevice.sealKey)
      expect(JSON.parse(openedAuth?.json ?? "{}")).toEqual(fixture.authLetter.payload)
      expect(await newPhone.driver.native.openAuthLetter(fixture.authLetter.sealed, [])).toBeNull()
      expect(JSON.parse(await existingPhone.openRing(fixture.ring.sealed))).toEqual(fixture.ring.payload)
    } finally {
      await server.close()
    }
  })

  it("lets a new phone in to the computers, and tells it about those that were off, too old or added later", () =>
    withServer(async (server) => {
      const iphone = await makePhone(server, "iPhone", [studio, laptop, desktop, oldBox])
      const ipad = await makePhone(server, "iPad")

      iphone.reached.delete(laptop.id)
      iphone.reached.delete(desktop.id)
      iphone.old.add(oldBox.id)

      expect(await iphone.store.signIn(true)).toBe(true)
      expect(await ipad.store.signIn(false)).toBe(true)
      expect(iphone.appleCalls).toEqual([{ nonce: iphone.id, requestEmail: true }])
      expect(ipad.appleCalls).toEqual([{ nonce: ipad.id, requestEmail: false }])
      expect(await Promise.all(server.rings.map(({ sealed }) => iphone.openRing(sealed)))).toEqual([RING_PAYLOAD])

      const [onIphone, onIpad] = await compareNumbers(iphone, ipad)

      await iphone.store.trust(onIphone)
      expect(iphone.added).toEqual([
        { environmentId: studio.id, computerName: "studio", publicKey: ipad.identity.linkKey, name: "iPad" },
      ])
      expect(iphone.store.getSnapshot().trusted[ipad.id]).toMatchObject({
        pending: [{ name: "MacBook Pro" }, { name: "Mac mini" }],
        tooOld: [{ name: "old-box" }],
      })

      await ipad.store.sync()
      expect(ipad.computers).toEqual([])

      await ipad.store.trust(onIpad)
      expect(ids(ipad.computers)).toEqual([studio.id])
      expect(ipad.store.getSnapshot()).toMatchObject({
        waitingForComputers: false,
        trusted: {
          [iphone.id]: {
            computers: { [studio.id]: { deviceId: studio.deviceId, name: "studio" } },
            theirPending: ["MacBook Pro", "Mac mini"],
            theirTooOld: ["old-box"],
          },
        },
      })

      iphone.reached.add(laptop.id)
      iphone.reached.add(desktop.id)
      await Promise.all([iphone.store.onComputerConnected(laptop.id), iphone.store.onComputerConnected(desktop.id)])
      expect(iphone.store.getSnapshot().trusted[ipad.id]?.pending).toEqual([])
      expect(Object.keys(iphone.store.getSnapshot().trusted[ipad.id]!.computers)).toEqual([
        studio.id,
        laptop.id,
        desktop.id,
      ])

      iphone.computers.push(buildServer)
      iphone.store.shareComputer(buildServer)
      iphone.reached.add(buildServer.id)
      await iphone.store.onComputerConnected(buildServer.id)

      await ipad.store.sync()
      expect(ids(ipad.computers).sort()).toEqual(ids([studio, laptop, desktop, buildServer]).sort())
      expect(ipad.store.getSnapshot().trusted[iphone.id]?.theirPending).toEqual([])

      ipad.reached.add(studio.id)
      await ipad.store.removeDevice(iphone.id)
      expect(ipad.removed).toEqual([{ environmentId: studio.id, deviceId: studio.deviceId }])
      expect(ipad.store.getSnapshot().removeMissed?.deviceName).toBe("iPhone")
      expect([...ipad.store.getSnapshot().removeMissed!.computers].sort()).toEqual([
        "Mac mini",
        "MacBook Pro",
        "build server",
      ])
      expect([...server.phones.keys()]).toEqual([ipad.id])

      await iphone.store.sync()
      expect(iphone.store.getSnapshot().account).toBeNull()
      expect(iphone.computers).toHaveLength(5)
    }))

  it("brings the computers over too when the new phone was the first to sign in", () =>
    withServer(async (server) => {
      const ipad = await makePhone(server, "iPad")
      const iphone = await makePhone(server, "iPhone", [studio])

      await ipad.store.signIn(false)
      await iphone.store.signIn(false)

      const [onIpad, onIphone] = await compareNumbers(ipad, iphone)

      await iphone.store.trust(onIphone)
      await ipad.store.trust(onIpad)
      expect(ids(ipad.computers)).toEqual([studio.id])
      expect(ids(iphone.computers)).toEqual([studio.id])
    }))

  it("ignores the letters of a stranger, and computers in a letter nobody signed", () =>
    withServer(async (server) => {
      const iphone = await makePhone(server, "iPhone", [studio])
      const ipad = await makePhone(server, "iPad")
      const stranger = await makePhone(server, "Stranger")

      for (const { store } of [iphone, ipad, stranger]) await store.signIn(false)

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
        for (const seal of [stranger.driver.native.sealAuthLetter, stranger.driver.native.sealBaseLetter])
          await stranger.store.sendLetter({ recipientId: ipad.id, sealed: await seal(evil, ipad.identity.sealKey) })
      }

      await send()
      const [onIphone, onIpad] = await compareNumbers(iphone, ipad)

      await iphone.store.trust(onIphone)
      await ipad.store.trust(onIpad)
      await send()
      await ipad.store.sync()
      expect(ids(ipad.computers)).toEqual([studio.id])
    }))

  it("keeps the computers when the person signs out or deletes the account, and stays signed in while the service is down", () =>
    withServer(async (server) => {
      const { store, computers } = await makePhone(server, "iPhone", [studio])

      await store.signIn(false)
      server.state.down = true
      await store.signOut()
      expect(store.getSnapshot()).toMatchObject({ serviceError: "Couldn't reach the account service." })
      expect(store.getSnapshot().account).not.toBeNull()

      server.state.down = false
      await store.signOut()
      expect(store.getSnapshot()).toMatchObject({ account: null, serviceError: null })
      expect(server.phones.size).toBe(0)

      await store.signIn(false)
      await store.deleteAccount()
      expect(store.getSnapshot().account).toBeNull()
      expect(server.deletedCodes).toHaveLength(1)
      expect(server.people.size).toBe(0)
      expect(ids(computers)).toEqual([studio.id])
    }))

  it(
    "leads two phones side by side from the sign-in to the computers, and removes one again",
    { timeout: 60_000 },
    () =>
      withServer(async (server) => {
        const user = userEvent.setup()
        const soon = { timeout: 15_000 }
        const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined)
        const peer = studio.peer
        const { driver: iphone, appleCalls } = await makePhone(server, "iPhone")
        const { driver: ipad } = await makePhone(server, "iPad")

        const first = open(undefined, undefined, undefined, undefined, {
          driver: iphone,
          persistence: memoryPersistence(),
          computers: DEMO_COMPUTERS.map((each) => ({ ...each, peer })),
        })

        const settings = first.show(<SettingsScreen />)

        await user.click(await screen.findByTestId("your-devices-row"))
        expect(first.pushed).toEqual(["/devices"])
        settings.unmount()

        const onIphone = within(first.show(<DevicesScreen />).container)

        await onIphone.findByText(/gets your computers with one Allow/)
        await user.click(onIphone.getByTestId("news-tick"))
        await user.click(onIphone.getByTestId("apple-sign-in"))
        await onIphone.findByText("This device", {}, soon)
        expect(appleCalls).toMatchObject([{ requestEmail: true }])

        const connected: Computer[] = []

        const second = open(undefined, undefined, undefined, undefined, {
          driver: ipad,
          persistence: memoryPersistence(),
          computers: [],
        })

        const onIpad = within(
          second.show(<Connect onConnected={(computer) => connected.push(computer)} store={nothingSaved} />).container,
        )

        await onIpad.findByText("Already use Vibest on another phone?")
        server.state.down = true
        await user.click(onIpad.getByTestId("connect-apple-sign-in"))
        await onIpad.findByText("Couldn't reach the account service.", {}, soon)
        server.state.down = false
        await user.click(onIpad.getByRole("button", { name: "Try again" }))
        await onIpad.findByText("Open Vibest on your iPhone", {}, soon)

        const code = (await onIphone.findByTestId("pairing-code", {}, soon)).textContent

        expect(onIphone.getByText("iPad wants your computers")).toBeTruthy()
        expect((await onIpad.findByTestId("pairing-code", {}, soon)).textContent).toBe(code)
        await user.click(onIphone.getByRole("button", { name: "Allow" }))
        await user.click(onIpad.getByRole("button", { name: "Same number" }))

        await waitFor(() => expect(ids(connected)).toEqual([DEMO_MACHINE]), soon)
        expect([...second.saved.keys()]).toEqual([DEMO_MACHINE, DEMO_SERVER])
        await onIphone.findByText("MacBook Pro is off. iPad gets it when this device next reaches it.", {}, soon)
        await onIpad.findByText("MacBook Pro is off. This device gets it when iPhone next reaches it.", {}, soon)

        await user.click(onIphone.getByRole("button", { name: "Remove iPad" }))
        alert.mock.lastCall?.[2]?.find(({ text }) => text === "Remove")?.onPress?.()
        await waitFor(() => expect(server.phones.size).toBe(1), soon)
        await waitFor(() => expect(onIphone.queryByText("iPad")).toBeNull(), soon)

        for (const name of ["Sign out", "Delete account"]) {
          await user.click(onIphone.getByRole("button", { name }))
          expect(alert.mock.lastCall?.[1]).toContain("computers and notifications on this device stay")
        }
      }),
  )

  it("shows the way of the demo without a service", async () => {
    const user = userEvent.setup()

    open(undefined, undefined, undefined, undefined, {}).show(<DevicesScreen />)
    await user.click(await screen.findByTestId("apple-sign-in"))
    await user.click(await screen.findByRole("button", { name: "Allow" }))
    await screen.findByText("MacBook Pro is off. iPad gets it when this device next reaches it.")
    expect(screen.getByRole("button", { name: "Remove iPad" })).toBeTruthy()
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
      getPermission: async () => "granted",
      requestPermission: async () => "granted",
      getToken: async () => null,
      unregister: async () => undefined,
      getPublicKey: async () => null,
      onTokenChange: () => () => undefined,
      useLastResponse: () => ({ identifier: "ring-1", data: { screen: "devices" } }),
      clearLastResponse: () => undefined,
      getPresented: async () => [],
      dismiss: async () => undefined,
      openSettings: async () => undefined,
      suppressForeground: () => undefined,
    }

    const app = open(undefined, undefined, undefined, { offered: false, driver: fakeDriver })

    app.show(<NotificationOpener offered />)
    await waitFor(() => expect(app.pushed).toEqual(["/devices"]))
  })
})
