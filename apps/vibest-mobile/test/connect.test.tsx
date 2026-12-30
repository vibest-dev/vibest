import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { newQueryClient } from "@vibest/app-api/context"
import { DEMO, DEMO_COMPUTERS, DEMO_LAPTOP, DEMO_MACHINE } from "@vibest/app-api/demo"
import type { Computer } from "@vibest/app-api/pairing"
import { useOpenAttention, useResolve } from "@vibest/app-api/project-data"
import { attentionKey } from "@vibest/app-api/queries"
import { DeviceLink } from "@vibest/schema/device-link"
import { emptyState } from "@vibest/state/watch-state"
import { Alert } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useComputers } from "../src/computers.ts"
import { Connect } from "../src/connect.tsx"
import { Connection } from "../src/connection.tsx"
import { type ComputerStore, deviceStore } from "../src/credentials.ts"
import { readLastSeen, writeLastSeen } from "../src/last-seen.ts"
import { HomeScreen } from "../src/screens/home.tsx"
import { ProjectScreen } from "../src/screens/project.tsx"
import { ProjectsScreen } from "../src/screens/projects.tsx"
import { SettingsScreen } from "../src/screens/settings.tsx"
import { readStored } from "../src/storage"
import { ThemeProvider } from "../src/theme.ts"
import { SCANNED } from "./camera.tsx"
import { pushed } from "./expo-router.tsx"
import { mount } from "./harness.tsx"
import { COMPUTER_THERE, emitNetwork, hasNetworkListener } from "./iroh.ts"

const PEER = { publicKey: "ab".repeat(32), relays: ["https://relay.example/"] } as const

const CODE = "0123456789abcdef0123456789abcdef"

const LINK = DeviceLink.encode({ ...PEER, secret: CODE })

const MINI: Computer = {
  id: "00000000-0000-4000-8000-000000000002",
  name: "mini",
  url: "http://vibest",
  token: "",
  deviceId: "00000000-0000-4000-8000-000000000009",
  peer: PEER,
}

const STUDIO: Computer = { ...MINI, id: "00000000-0000-4000-8000-000000000003", name: "studio" }

const memoryStore = (demoOnly = false) => {
  const saved: Computer[] = []

  const store: ComputerStore = {
    demoOnly,
    read: async () => [...saved],
    add: async (computer) => void saved.push(computer),
    signedOut: async () => undefined,
    remove: async (id) => {
      const at = saved.findIndex((each) => each.id === id)

      if (at !== -1) saved.splice(at, 1)
    },
  }

  return { saved, store }
}

const SIGNED_IN = `${JSON.stringify({ deviceId: MINI.deviceId, environmentId: MINI.id, name: MINI.name })}\n`

const answering = (answer: string) => {
  Object.assign(COMPUTER_THERE, { asked: [], answer, offline: false })

  return COMPUTER_THERE
}

const open = (store: ComputerStore, link?: string) => {
  const connected: Computer[] = []

  render(
    <ThemeProvider>
      <Connect link={link} onConnected={(computer) => connected.push(computer)} store={store} />
    </ThemeProvider>,
  )

  return connected
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Connect", () => {
  it("signs in with the scanned code and saves the computer", async () => {
    const { saved, store } = memoryStore()
    const there = answering(SIGNED_IN)
    const connected = open(store)
    const user = userEvent.setup()

    const first = screen.getByText("On your computer, open Settings, then Environments, and scan the code.")

    expect(first.nextElementSibling?.textContent).toBe("Or run vibest environment invite there.")

    SCANNED.data = LINK
    await user.click(screen.getByRole("button", { name: "Scan the code" }))
    await user.click(await screen.findByRole("button", { name: "Camera" }))

    await vi.waitFor(() => expect(connected).toEqual([MINI]))
    expect(saved).toEqual([MINI])
    expect(there.asked).toEqual([
      {
        protocol: "vibest/redeem/1",
        peer: PEER.publicKey,
        text: `${JSON.stringify({ secret: CODE, name: "Test phone" })}\n`,
      },
    ])
  })

  it("says why a pasted link does not work and lets the person try again", async () => {
    const { saved, store } = memoryStore()

    answering("")
    open(store)
    const user = userEvent.setup()

    await user.type(screen.getByLabelText("Link"), LINK)
    await user.click(screen.getByRole("button", { name: "Connect" }))
    await screen.findByText("This code was used or is too old. Make a new one on your computer.")
    expect(saved).toEqual([])
    expect(screen.getByRole("button", { name: "Scan the code" })).toBeTruthy()
    await user.clear(screen.getByLabelText("Link"))
    await user.type(screen.getByLabelText("Link"), "not a code")
    await user.click(screen.getByRole("button", { name: "Connect" }))
    await screen.findByText("This is not a code of Vibest.")
  })

  it("asks before it uses a link another app opened", async () => {
    const { store } = memoryStore()
    const hold = Promise.withResolvers<void>()
    const originalAdd = store.add
    const slowStore: ComputerStore = { ...store, add: (computer) => hold.promise.then(() => originalAdd(computer)) }
    const there = answering(SIGNED_IN)
    const connected = open(slowStore, LINK)

    await screen.findByText("Connect to this environment?")
    expect(there.asked).toEqual([])
    await userEvent.setup().click(screen.getByRole("button", { name: "Connect" }))
    await vi.waitFor(() => expect(screen.getByTestId("connect-go").getAttribute("aria-disabled")).toBe("true"))
    expect(screen.getByRole("progressbar")).toBeTruthy()
    expect(screen.getByText("Connect to this environment?")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Scan the code" })).toBeNull()
    hold.resolve()
    await vi.waitFor(() => expect(connected).toEqual([MINI]))
  })

  it("opens the demo without a computer; the web preview offers only the demo", async () => {
    const { saved, store } = memoryStore(true)

    const Start = () => {
      const { list, refresh } = useComputers()

      return list.length === 0 ? <Connect onConnected={() => void refresh()} store={store} /> : <ProjectsScreen />
    }

    render(
      <ThemeProvider>
        <Connection store={store}>
          <Start />
        </Connection>
      </ThemeProvider>,
    )

    await userEvent.setup().click(await screen.findByRole("button", { name: "Try the demo" }))
    expect(screen.queryByLabelText("Link")).toBeNull()

    expect(await screen.findByRole("button", { name: "vibest" })).toBeTruthy()
    expect(saved[0]?.url).toBe("demo")
  })
})

describe("the computers of this phone", () => {
  it("a page that was open before a computer was added follows it", async () => {
    const { store } = memoryStore(true)
    const user = userEvent.setup()

    const Page = () => {
      const { showDemo } = useComputers()
      const { open: asks } = useOpenAttention()
      const { mutate } = useResolve()

      return (
        <>
          <button onClick={() => void showDemo()}>Show the demo</button>
          {asks.map(({ ask }) => (
            <button key={ask.attentionId} onClick={() => mutate({ item: ask })}>
              {ask.summary}
            </button>
          ))}
        </>
      )
    }

    render(
      <ThemeProvider>
        <Connection store={store}>
          <Page />
        </Connection>
      </ThemeProvider>,
    )

    await user.click(await screen.findByRole("button", { name: "Show the demo" }))
    await user.click(await screen.findByRole("button", { name: "Approve the web UI spec?" }))
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Approve the web UI spec?" })).toBeNull())
  })

  it("keeps lists for later, and nothing of a computer that was removed", async () => {
    const { saved, store } = memoryStore()
    const client = newQueryClient()
    const seen = { state: emptyState(""), at: 1 }

    answering("")
    saved.push(STUDIO, MINI)

    for (const { id } of saved) {
      client.setQueryData(attentionKey(id), [])
      client.setQueryData(["screen", id, "ses_1"], { text: "a terminal" })
    }

    writeLastSeen(client, { [STUDIO.id]: seen, [MINI.id]: seen })
    expect(readStored("last-seen-1")).not.toContain("a terminal")

    const Remove = () => {
      const { remove } = useComputers()

      return <button onClick={() => void remove(MINI.id)}>Remove</button>
    }

    render(
      <ThemeProvider>
        <Connection store={store}>
          <Remove />
        </Connection>
      </ThemeProvider>,
    )

    await userEvent.setup().click(await screen.findByRole("button", { name: "Remove" }))
    await vi.waitFor(() => expect(readStored("last-seen-1")).not.toContain(MINI.id))

    const later = newQueryClient()

    expect(Object.keys(readLastSeen(later))).toEqual([STUDIO.id])
    expect(later.getQueryData(attentionKey(STUDIO.id))).toEqual([])
  })

  it("returns to Connect when leaving the demo with no paired environment, and stays on Settings when one is paired", async () => {
    const user = userEvent.setup()
    const { saved, store } = memoryStore()

    saved.push(DEMO_COMPUTERS[0]!)
    pushed.length = 0
    render(
      <ThemeProvider>
        <Connection store={store}>
          <SettingsScreen />
        </Connection>
      </ThemeProvider>,
    )

    await user.click(await screen.findByRole("button", { name: "Leave the demo" }))
    await vi.waitFor(() => expect(pushed).toEqual(["/connect"]))
    expect(saved).toEqual([])
    cleanup()

    answering("")
    saved.push(MINI, DEMO_COMPUTERS[0]!)
    pushed.length = 0
    render(
      <ThemeProvider>
        <Connection store={store}>
          <SettingsScreen />
        </Connection>
      </ThemeProvider>,
    )

    await user.click(await screen.findByRole("button", { name: "Leave the demo" }))
    await screen.findByText("Show the demo")
    expect(pushed).toEqual([])
    expect(saved).toEqual([MINI])
  })

  it("shows no internet connection as soon as network is lost and disables New agent while disconnected", async () => {
    const { saved, store } = memoryStore()

    answering("").offline = true
    saved.push(MINI)
    render(
      <ThemeProvider>
        <Connection store={store}>
          <HomeScreen />
        </Connection>
      </ThemeProvider>,
    )

    await screen.findByTestId("fab")
    await vi.waitFor(() => expect(hasNetworkListener("networkLost")).toBe(true))
    act(() => emitNetwork("networkLost"))
    expect(await screen.findByText("This phone has no internet connection.")).toBeTruthy()
    expect(screen.getByTestId("fab").getAttribute("aria-disabled")).toBe("true")
    cleanup()

    const offline = mount({}, DEMO_LAPTOP)

    offline.show(<ProjectScreen environmentId={DEMO_LAPTOP} projectId={DEMO.notes} />)
    expect((await screen.findByTestId("fab")).getAttribute("aria-disabled")).toBe("true")
    await offline.done()
    cleanup()

    const online = mount({}, DEMO_MACHINE)

    online.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    await screen.findByText("Ship 1.4")
    expect(screen.getByTestId("fab").getAttribute("aria-disabled")).not.toBe("true")
    await online.done()
  })
})

it("the phone's key store keeps several computers, one of each", async () => {
  const there = answering("")

  await deviceStore.add(MINI)
  await deviceStore.add(STUDIO)
  await deviceStore.add({ ...MINI, name: "newer" })
  expect(await deviceStore.read()).toEqual([{ ...MINI, name: "newer" }, STUDIO])
  expect(there.asked).toEqual([])

  await deviceStore.signedOut(STUDIO.id)
  await deviceStore.remove(MINI.id)
  await deviceStore.signedOut(MINI.id)
  expect(await deviceStore.read()).toEqual([{ ...STUDIO, signedOut: true }])
  await vi.waitFor(() => expect(there.asked[0]?.protocol).toBe("vibest/pipe/1"))
})

it("a computer that does not answer while it is removed still lists this phone, and the person hears it", async () => {
  const told = vi.spyOn(Alert, "alert")
  answering("").offline = true
  await deviceStore.add(MINI)
  await deviceStore.remove(MINI.id)
  await vi.waitFor(
    () =>
      expect(told).toHaveBeenCalledWith(
        "Removed from this phone only",
        "mini was offline, so it still lists this phone. Remove it there, in Settings or with vibest device remove.",
      ),
    4000,
  )
  expect((await deviceStore.read()).map(({ id }) => id)).not.toContain(MINI.id)
})
