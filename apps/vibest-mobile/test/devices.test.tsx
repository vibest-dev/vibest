import fs from "node:fs"
import path from "node:path"

import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DeviceAddUnsupported } from "@vibest/app-api/connection-problem"
import { type Computer, PIPE_BASE } from "@vibest/app-api/pairing"
import { Id as EnvironmentId } from "@vibest/schema/environment-id"
import { Alert, type AlertButton } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { Connect } from "../src/connect.tsx"
import type { ComputerStore } from "../src/credentials.ts"
import { YOUR_DEVICES_OFFERED } from "../src/devices/context.tsx"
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

const STUDIO_ID = "11111111-1111-4111-8111-111111111111"
const LAPTOP_ID = "22222222-2222-4222-8222-222222222222"
const OLD_BOX_ID = "33333333-3333-4333-8333-333333333333"
const MINI_ID = "44444444-4444-4444-8444-444444444444"

const makeMemoryComputerStore = (): ComputerStore & { readonly items: Computer[] } => {
  const items: Computer[] = []

  return {
    items,
    demoOnly: false,
    read: async () => [...items],
    add: async (computer) => {
      const idx = items.findIndex((each) => each.id === computer.id)

      if (idx === -1) items.push(computer)
      else items[idx] = computer
    },
    signedOut: async () => undefined,
    remove: async (id) => {
      const idx = items.findIndex((each) => each.id === id)

      if (idx !== -1) items.splice(idx, 1)
    },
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

    const store = makeMemoryComputerStore()

    app.show(<Connect onConnected={() => undefined} store={store} />)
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
        await newPhone.driver.pairCommit(fixture.newDevice.linkKey, fixture.newDevice.sealKey, fixture.newDevice.nonce),
      ).toBe(fixture.newDevice.commit)
      expect(
        await existingPhone.driver.pairCommit(
          fixture.existingDevice.linkKey,
          fixture.existingDevice.sealKey,
          fixture.existingDevice.nonce,
        ),
      ).toBe(fixture.existingDevice.commit)
      expect(
        await newPhone.driver.pairCode(
          fixture.newDevice.linkKey,
          fixture.newDevice.sealKey,
          fixture.newDevice.nonce,
          fixture.existingDevice.linkKey,
          fixture.existingDevice.sealKey,
          fixture.existingDevice.nonce,
        ),
      ).toBe(fixture.pairing.formatted)
      expect(
        await newPhone.driver.signRequest(
          fixture.signedRequest.method,
          fixture.signedRequest.path,
          fixture.signedRequest.timestamp,
          fixture.signedRequest.body,
        ),
      ).toBe(fixture.signedRequest.authorization)

      expect(JSON.parse(await existingPhone.driver.openBaseLetter(fixture.baseLetter.sealed))).toEqual(
        fixture.baseLetter.payload,
      )

      const openedAuth = await newPhone.driver.openAuthLetter(fixture.authLetter.sealed, [
        fixture.existingDevice.sealKey,
      ])

      expect(openedAuth?.senderSealKey).toBe(fixture.existingDevice.sealKey)
      expect(JSON.parse(openedAuth?.json ?? "{}")).toEqual(fixture.authLetter.payload)
      expect(await newPhone.driver.openAuthLetter(fixture.authLetter.sealed, [])).toBeNull()
      expect(JSON.parse(await existingPhone.openRing(fixture.ring.sealed))).toEqual(fixture.ring.payload)
    } finally {
      await server.close()
    }
  })

  it("lets two phones admit each other end-to-end against the loopback service, handles waiting letters, offline/old computers, sharing, removal, and deletion", async () => {
    const server = await startLoopbackAccountServer()

    try {
      const studio = makeComputer(STUDIO_ID, "studio", "00000000-0000-4000-8000-000000000011", "ab")
      const laptop = makeComputer(LAPTOP_ID, "MacBook Pro", "00000000-0000-4000-8000-000000000022", "cd")
      const oldBox = makeComputer(OLD_BOX_ID, "old-box", "00000000-0000-4000-8000-000000000033", "ef")
      const mini = makeComputer(MINI_ID, "Mac mini", "00000000-0000-4000-8000-000000000044", "12")

      const onlineOnE = new Set<string>([STUDIO_ID, OLD_BOX_ID])
      const computersOnE: Computer[] = [studio, laptop, oldBox]
      const computersOnN: Computer[] = []
      const onlineOnN = new Set<string>([STUDIO_ID])
      const addedCalls: { readonly environmentId: string; readonly publicKey: string; readonly name: string }[] = []
      const removedCalls: { readonly environmentId: string; readonly deviceId: string }[] = []
      let addedSeq = 0

      const driverE = await createWebCryptoDevicesDriver({
        serviceUrl: server.url,
        deviceName: "iPhone",
        now: () => server.state.nowMs,
      })

      const driverN = await createWebCryptoDevicesDriver({
        serviceUrl: server.url,
        deviceName: "iPad",
        now: () => server.state.nowMs,
      })

      const stranger = await createWebCryptoDevicesDriver({
        serviceUrl: server.url,
        deviceName: "Stranger",
        now: () => server.state.nowMs,
      })

      const bridgeE: DevicesBridge = {
        listComputers: () => computersOnE,
        isConnected: (id) => onlineOnE.has(id),
        addDevice: async ({ environmentId, computerName, publicKey, name }) => {
          if (environmentId === OLD_BOX_ID) throw DeviceAddUnsupported.of(computerName)
          addedSeq += 1
          addedCalls.push({ environmentId, publicKey, name })

          return {
            deviceId: EnvironmentId.make(`00000000-0000-4000-8000-${String(500 + addedSeq).padStart(12, "0")}`),
            environmentId: EnvironmentId.make(environmentId),
            name: computerName,
          }
        },
        removeDevice: async (request) => {
          removedCalls.push(request)
        },
        saveComputer: async (computer) => {
          computersOnE.push(computer)
        },
        getPushToken: async () => "a3f90123456789abcdef0123456789abcdef0123456789abcdef0123456789ab",
      }

      const bridgeN: DevicesBridge = {
        listComputers: () => computersOnN,
        isConnected: (id) => onlineOnN.has(id),
        addDevice: async ({ environmentId, computerName }) => ({
          deviceId: EnvironmentId.make("00000000-0000-4000-8000-000000000999"),
          environmentId: EnvironmentId.make(environmentId),
          name: computerName,
        }),
        removeDevice: async (request) => {
          removedCalls.push(request)
        },
        saveComputer: async (computer) => {
          const idx = computersOnN.findIndex((each) => each.id === computer.id)

          if (idx === -1) computersOnN.push(computer)
          else computersOnN[idx] = computer
        },
        getPushToken: async () => null,
      }

      const storeE = new DevicesStore(driverE.driver, bridgeE, memoryPersistence())
      const storeN = new DevicesStore(driverN.driver, bridgeN, memoryPersistence())
      const storeStranger = new DevicesStore(stranger.driver, bridgeN, memoryPersistence())

      expect(await storeE.signIn(true)).toBe(true)
      expect(driverE.appleCalls).toEqual([{ nonce: driverE.identity.phoneId, requestEmail: true }])
      expect(storeE.getSnapshot().account?.news).toBe(true)

      expect(await storeN.signIn(false)).toBe(true)
      expect(driverN.appleCalls).toEqual([{ nonce: driverN.identity.phoneId, requestEmail: false }])
      expect(server.rings).toHaveLength(1)
      expect(JSON.parse(await driverE.openRing(server.rings[0]!.sealed))).toEqual({
        title: "Vibest",
        body: "A new device wants your computers",
        screen: "devices",
      })

      expect(await storeStranger.signIn(false)).toBe(true)

      const strangerAuthLetter = await stranger.driver.sealAuthLetter(
        JSON.stringify({
          type: "computers",
          name: "Stranger",
          computers: [
            {
              environmentId: MINI_ID,
              deviceId: "00000000-0000-4000-8000-000000000888",
              senderDeviceId: "00000000-0000-4000-8000-000000000889",
              name: "Evil",
              publicKey: "ff".repeat(32),
              relays: ["https://evil.example/"],
            },
          ],
        }),
        driverN.identity.sealKey,
      )

      const forgedBaseComputers = await stranger.driver.sealBaseLetter(
        JSON.stringify({
          type: "computers",
          name: "Forged",
          computers: [
            {
              environmentId: MINI_ID,
              deviceId: "00000000-0000-4000-8000-000000000887",
              senderDeviceId: "00000000-0000-4000-8000-000000000886",
              name: "Forged",
              publicKey: "ee".repeat(32),
              relays: ["https://forged.example/"],
            },
          ],
        }),
        driverN.identity.sealKey,
      )

      await storeStranger.sendLetter(driverN.identity.phoneId, strangerAuthLetter)
      await storeStranger.sendLetter(driverN.identity.phoneId, forgedBaseComputers)

      await storeE.sync()
      await storeN.sync()
      await storeE.sync()
      await storeN.sync()

      const pairingE = storeE.getSnapshot().pairings.find((each) => each.peerPhoneId === driverN.identity.phoneId)
      const pairingN = storeN.getSnapshot().pairings.find((each) => each.peerPhoneId === driverE.identity.phoneId)

      expect(pairingE?.stage).toBe("confirm")
      expect(pairingN?.stage).toBe("confirm")
      expect(pairingE?.code).toMatch(/^\d{3} \d{3}$/)
      expect(pairingN?.code).toBe(pairingE?.code)
      expect(computersOnN).toEqual([])

      await storeE.allow(pairingE!.pairId)
      expect(addedCalls).toEqual([{ environmentId: STUDIO_ID, publicKey: driverN.identity.linkKey, name: "iPad" }])
      expect(storeE.getSnapshot().trusted[driverN.identity.phoneId]?.pendingComputers).toEqual([
        { id: LAPTOP_ID, name: "MacBook Pro" },
      ])
      expect(storeE.getSnapshot().trusted[driverN.identity.phoneId]?.needsUpgradeComputers).toEqual([
        { id: OLD_BOX_ID, name: "old-box" },
      ])

      await storeN.sync()
      expect(computersOnN).toEqual([])

      await storeN.confirmSameNumber(pairingN!.pairId)
      expect(computersOnN.map((each) => each.id)).toEqual([STUDIO_ID])
      expect(storeN.getSnapshot().incomingPending[driverE.identity.phoneId]).toEqual({
        senderName: "iPhone",
        computers: ["MacBook Pro"],
      })
      expect(storeN.getSnapshot().incomingTooOld[driverE.identity.phoneId]).toEqual(["old-box"])
      expect(storeN.getSnapshot().trusted[driverE.identity.phoneId]?.computers[STUDIO_ID]).toBe(studio.deviceId)

      const strangerAfterTrust = await stranger.driver.sealAuthLetter(
        JSON.stringify({
          type: "computers",
          name: "Stranger",
          computers: [
            {
              environmentId: MINI_ID,
              deviceId: "00000000-0000-4000-8000-000000000777",
              senderDeviceId: "00000000-0000-4000-8000-000000000776",
              name: "Evil",
              publicKey: "ff".repeat(32),
              relays: ["https://evil.example/"],
            },
          ],
        }),
        driverN.identity.sealKey,
      )

      await storeStranger.sendLetter(driverN.identity.phoneId, strangerAfterTrust)
      await storeN.sync()
      expect(computersOnN.map((each) => each.id)).toEqual([STUDIO_ID])

      onlineOnE.add(LAPTOP_ID)
      await storeE.onComputerConnected(LAPTOP_ID)
      expect(storeE.getSnapshot().trusted[driverN.identity.phoneId]?.pendingComputers).toEqual([])

      await storeN.sync()
      expect(computersOnN.map((each) => each.id)).toEqual([STUDIO_ID, LAPTOP_ID])
      expect(storeN.getSnapshot().incomingPending[driverE.identity.phoneId]).toBeUndefined()

      computersOnE.push(mini)
      onlineOnE.add(MINI_ID)
      await storeE.shareComputer(mini)
      await storeN.sync()
      expect(computersOnN.map((each) => each.id)).toEqual([STUDIO_ID, LAPTOP_ID, MINI_ID])

      const missed = await storeN.removeDevice(driverE.identity.phoneId)

      expect(removedCalls).toEqual([{ environmentId: STUDIO_ID, deviceId: studio.deviceId }])
      expect(missed).toEqual({ deviceName: "iPhone", computers: ["MacBook Pro", "Mac mini"] })
      expect(storeN.getSnapshot().trusted[driverE.identity.phoneId]).toBeUndefined()
      expect(server.phones.has(driverE.identity.phoneId)).toBe(false)

      server.state.down = true
      expect(await storeN.sync()).toBe(false)
      expect(storeN.getSnapshot().serviceError).toBe("Couldn't reach the account service.")
      server.state.down = false
      expect(await storeN.sync()).toBe(true)
      expect(storeN.getSnapshot().serviceError).toBeNull()

      expect(await storeN.signOut()).toBe(true)
      expect(storeN.getSnapshot().account).toBeNull()
      expect(computersOnN.map((each) => each.id)).toEqual([STUDIO_ID, LAPTOP_ID, MINI_ID])

      expect(await storeN.signIn(false)).toBe(true)
      expect(await storeN.deleteAccount()).toBe(true)
      expect(storeN.getSnapshot().account).toBeNull()
      expect(server.deletedCodes).toHaveLength(1)
      expect(server.people.size).toBe(0)
      expect(computersOnN.map((each) => each.id)).toEqual([STUDIO_ID, LAPTOP_ID, MINI_ID])
    } finally {
      await server.close()
    }
  })

  it("renders Settings row, signed-out tick, Connect offer and waiting, six digits on both sides, list, Remove, Sign out, Delete account, and unreachable", async () => {
    const server = await startLoopbackAccountServer()
    const user = userEvent.setup()

    try {
      const driverE = await createWebCryptoDevicesDriver({
        serviceUrl: server.url,
        deviceName: "iPhone",
        now: () => server.state.nowMs,
      })

      const driverN = await createWebCryptoDevicesDriver({
        serviceUrl: server.url,
        deviceName: "iPad",
        now: () => server.state.nowMs,
      })

      const persistenceE = memoryPersistence()
      const persistenceN = memoryPersistence()

      const appE = open(undefined, undefined, undefined, undefined, {
        offered: true,
        driver: driverE.driver,
        persistence: persistenceE,
      })

      const settings = appE.show(<SettingsScreen />)

      await user.click(await screen.findByTestId("your-devices-row"))
      expect(appE.pushed).toEqual(["/devices"])
      settings.unmount()

      const signedOutView = appE.show(<DevicesScreen />)

      await screen.findByText(/gets your computers with one Allow/i)
      await user.click(screen.getByTestId("news-tick"))
      await user.click(screen.getByTestId("apple-sign-in"))
      await screen.findByTestId("device-self")
      expect(driverE.appleCalls[0]?.requestEmail).toBe(true)
      expect(screen.getByText("This device")).toBeTruthy()
      signedOutView.unmount()

      const storeN = makeMemoryComputerStore()

      const appN = open(undefined, undefined, undefined, undefined, {
        offered: true,
        driver: driverN.driver,
        persistence: persistenceN,
        saveComputer: (computer) => storeN.add(computer),
      })

      const connectView = appN.show(<Connect onConnected={() => undefined} store={storeN} />)

      await screen.findByText("Already use Vibest on another phone?")
      await user.click(screen.getByTestId("connect-apple-sign-in"))
      await screen.findByText("Open Vibest on your iPhone")
      await waitFor(() => expect(server.letters.length).toBe(1))
      expect(driverN.appleCalls[0]?.requestEmail).toBe(false)
      await user.click(screen.getByTestId("scan-instead"))
      await screen.findByText("Scan the code")
      connectView.unmount()

      const step1E = appE.show(<DevicesScreen />)

      await screen.findByText("A new device wants your computers")
      step1E.unmount()

      const step2N = appN.show(<DevicesScreen />)

      await screen.findByText("Open Vibest on your iPhone")
      step2N.unmount()

      const digitsExisting = appE.show(<DevicesScreen />)

      await screen.findByText("iPad wants your computers")
      const codeOnE = screen.getByTestId("pairing-code").textContent

      expect(codeOnE).toMatch(/^\d{3} \d{3}$/)
      expect(screen.getByTestId("allow-device")).toBeTruthy()
      expect(screen.getByTestId("reject-device")).toBeTruthy()
      digitsExisting.unmount()

      const digitsNew = appN.show(<Connect onConnected={() => undefined} store={storeN} />)

      await screen.findByText("Check the number")
      expect(screen.getByTestId("pairing-code").textContent).toBe(codeOnE)
      expect(screen.getByTestId("same-number")).toBeTruthy()
      expect(screen.getByTestId("not-same-number")).toBeTruthy()
      digitsNew.unmount()

      const alerts: { readonly title: string; readonly message: string; readonly buttons: readonly AlertButton[] }[] =
        []

      vi.spyOn(Alert, "alert").mockImplementation((title, message, buttons) => {
        alerts.push({ title: title ?? "", message: message ?? "", buttons: buttons ?? [] })
      })

      const demoApp = open(undefined, undefined, undefined, undefined, { offered: true })
      const demoView = demoApp.show(<DevicesScreen />)

      await user.click(await screen.findByTestId("apple-sign-in"))
      await screen.findByText("This device")
      await screen.findByText("iPad")
      await screen.findByText(/MacBook Pro is off/i)
      await user.click(screen.getByTestId("sign-out"))
      expect(alerts.at(-1)?.message).toContain("computers and notifications on this device stay")
      await user.click(screen.getByTestId("delete-account"))
      expect(alerts.at(-1)?.message).toContain("computers and notifications on this device stay")
      demoView.unmount()

      await server.close()

      const unreachableView = appE.show(<DevicesScreen />)

      await screen.findByText("Couldn't reach the account service.")
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
      unreachableView.unmount()
    } finally {
      await server.close()
    }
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
