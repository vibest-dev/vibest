import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { newQueryClient } from "@vibest/app-api/context"
import type { Computer } from "@vibest/app-api/pairing"
import { useOpenAttention, useResolve } from "@vibest/app-api/project-data"
import { attentionKey } from "@vibest/app-api/queries"
import { emptyState } from "@vibest/state/watch-state"
import { Alert } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useComputers } from "../src/computers.ts"
import { Connect } from "../src/connect.tsx"
import { Connection } from "../src/connection.tsx"
import { type ComputerStore, deviceStore } from "../src/credentials.ts"
import { readLastSeen, writeLastSeen } from "../src/last-seen.ts"
import { ProjectsScreen } from "../src/screens/projects.tsx"
import { readStored } from "../src/storage"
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

const STUDIO: Computer = { ...MINI, id: "00000000-0000-4000-8000-000000000003", name: "studio" }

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

    answering(502)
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
})

it("the phone's key store keeps several computers, one of each", async () => {
  const bodies = answering(200)

  await deviceStore.add(MINI)
  await deviceStore.add(STUDIO)
  await deviceStore.add({ ...MINI, token: "newer" })
  expect(await deviceStore.read()).toEqual([{ ...MINI, token: "newer" }, STUDIO])

  await deviceStore.remove(MINI.id)
  expect(await deviceStore.read()).toEqual([STUDIO])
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
    expect(told).toHaveBeenCalledWith("Removed from this phone only", expect.stringContaining("vibest device remove")),
  )
  expect((await deviceStore.read()).map(({ id }) => id)).not.toContain(MINI.id)
})
