import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Computer } from "@vibest/app-api/pairing"
import { Alert } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useComputers } from "../src/computers.ts"
import { Connect } from "../src/connect.tsx"
import { Connection } from "../src/connection.tsx"
import { type ComputerStore, deviceStore } from "../src/credentials.ts"
import { ProjectsScreen } from "../src/screens/projects.tsx"
import { ThemeProvider } from "../src/theme.ts"
import { SCANNED } from "./camera.tsx"

const LINK = "https://mini.tail1.ts.net/auth/enter?code=c0de"

const MINI: Computer = {
  id: "00000000-0000-4000-8000-000000000002",
  name: "mini",
  url: "https://mini.tail1.ts.net",
  token: "t0ken",
  deviceId: "dev_000000000001TestTestTestTe",
}

const memoryStore = (demoOnly = false) => {
  const saved: Computer[] = []

  const store: ComputerStore = {
    demoOnly,
    read: async () => [...saved],
    add: async (computer) => void saved.push(computer),
    remove: async () => void saved.pop(),
  }

  return { saved, store }
}

const answering = (status: number) => {
  const bodies: string[] = []

  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    bodies.push(String(init.body))

    return Response.json(
      { deviceId: MINI.deviceId, token: MINI.token, environmentId: MINI.id, name: MINI.name },
      { status },
    )
  })

  return bodies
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
    const bodies = answering(200)
    const connected = open(store)
    const user = userEvent.setup()

    SCANNED.data = LINK
    await user.click(screen.getByRole("button", { name: "Scan the code" }))
    await user.click(await screen.findByRole("button", { name: "Camera" }))

    await vi.waitFor(() => expect(connected).toEqual([MINI]))
    expect(saved).toEqual([MINI])
    expect(bodies).toEqual([JSON.stringify({ code: "c0de", name: "Test phone" })])
  })

  it("says why a pasted link does not work and lets the person try again", async () => {
    const { saved, store } = memoryStore()

    answering(410)
    open(store)
    const user = userEvent.setup()

    await user.type(screen.getByLabelText("Link"), LINK)
    await user.click(screen.getByRole("button", { name: "Connect" }))
    await screen.findByText(/This code was used or is too old/)
    expect(saved).toEqual([])
    expect(screen.getByRole("button", { name: "Scan the code" })).toBeTruthy()
  })

  it("asks before it uses a link another app opened", async () => {
    const { store } = memoryStore()
    const bodies = answering(200)
    const connected = open(store, LINK)

    await screen.findByText("Connect to mini.tail1.ts.net?")
    expect(bodies).toEqual([])
    await userEvent.setup().click(screen.getByRole("button", { name: "Connect" }))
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

it("the phone's key store keeps several computers, one of each", async () => {
  const bodies = answering(200)
  const other = { ...MINI, id: "00000000-0000-4000-8000-000000000003", name: "studio" }

  await deviceStore.add(MINI)
  await deviceStore.add(other)
  await deviceStore.add({ ...MINI, token: "newer" })
  expect(await deviceStore.read()).toEqual([{ ...MINI, token: "newer" }, other])

  await deviceStore.remove(MINI.id)
  expect(await deviceStore.read()).toEqual([other])
  expect(bodies).toHaveLength(2)
})

it("a sign-in that is replaced is given back only where it was made", async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }))
  vi.stubGlobal("fetch", fetch)
  await deviceStore.add(MINI)
  await deviceStore.add({ ...MINI, url: "https://other.tail2.ts.net", token: "newer" })
  const [url, init] = fetch.mock.lastCall!
  expect(url).toBe(`${MINI.url}/api/experimental/device/${MINI.deviceId}`)
  expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${MINI.token}`)
})

it("a computer that does not answer while it is removed still lists this phone, and the person hears it", async () => {
  const told = vi.spyOn(Alert, "alert")
  answering(200)
  await deviceStore.add(MINI)
  answering(502)
  await deviceStore.remove(MINI.id)
  await vi.waitFor(() =>
    expect(told).toHaveBeenCalledWith("Removed on this phone only", expect.stringContaining("vibest device remove")),
  )
  expect((await deviceStore.read()).map(({ id }) => id)).not.toContain(MINI.id)
})
