import type { Socket } from "net"

import { expect, it } from "vitest"

import { VibestFeed, type FeedHost, STATE } from "./vibest-feed.ts"
import { LOCAL, MINI, environmentOf, sessionOf } from "./vibest-mock.ts"
import { VIEW } from "./view-state-slots.ts"
import { type Lists, viewOf } from "./watch-state.ts"

interface FakeContext {
  readonly spawn: (task: (cx: FakeContext) => Promise<void>) => void
  readonly timer: { readonly after: (ms: number, again: (cx: FakeContext) => void) => void }
  readonly notify: () => void
}

it("reads vibestd's address again after the connection drops and reconnects to its new port", async () => {
  let port = 1000
  const connected: number[] = []
  const retries: Array<(cx: FakeContext) => void> = []

  const dropped: Socket = { write: async () => undefined, read: async () => null, close: () => undefined }

  const host: FeedHost = {
    server: async () => ({ url: `http://127.0.0.1:${port}`, port, token: "t" }),
    connect: async (at) => {
      connected.push(at)

      return dropped
    },
    inventory: async () => ({ environmentId: LOCAL, data: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    lists: async () => ({ projects: [], sessions: [], statuses: [], harnesses: [] }),
  }

  const cx: FakeContext = {
    spawn: (task) => void task(cx),
    timer: { after: (_ms, again) => void retries.push(again) },
    notify: () => undefined,
  }

  const feed = new VibestFeed(host, () => undefined)

  feed.start(cx as never)
  await expect.poll(() => retries.length).toBe(1)
  port = 2000
  retries.shift()!(cx)
  await expect.poll(() => retries.length).toBe(1)
  feed.stop()

  expect(connected).toEqual([1000, 2000])
})

const SESSION = (title: string) => sessionOf({ title, sessionId: "s1" }).session

const connected = (id: string) =>
  JSON.stringify({ environmentId: id, type: "server.connected", eventId: "evt_1", createdAt: 1, data: { stream: "s" } })

const stream = (...events: string[]) =>
  new TextEncoder().encode(
    `HTTP/1.0 200 OK\r\ncontent-type: text/event-stream\r\n\r\n${events.map((e) => `data: ${e}\n\n`).join("")}`,
  )

it("uses the inventory owner when a peer connects first and there are no local projects", async () => {
  const reads: [string, boolean][] = []
  const frames = [stream(connected(MINI), connected(LOCAL))]
  const peer = { ...environmentOf(MINI, "local", "connected"), here: [{ runtime: "hc", visible: true, as: "mini-hc" }] }

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? new Promise(() => undefined),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [peer], cursor: {} }),
    read: () => "",
    write: () => undefined,
    lists: async (environmentId, local) => {
      reads.push([environmentId, local])

      return { projects: [], sessions: [], statuses: [], harnesses: [] }
    },
  }

  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined }, notify: () => undefined }
  const feed = new VibestFeed(host, () => undefined)
  feed.start(cx as never)
  await expect.poll(() => feed.state.note).toBe("")
  feed.stop()
  expect(reads).toEqual([
    [MINI, false],
    [LOCAL, true],
  ])
  expect(feed.state.localEnvironmentId).toBe(LOCAL)
  expect(feed.state.environments).toEqual([peer])
})

it("starts against an empty daemon without consuming machine-keyed actions, tabs or cached sessions", async () => {
  const legacy = new Map([
    [
      "vibest.state",
      JSON.stringify({
        projects: [{ machine: "local" }],
        sessions: [{ machine: "local", session: { sessionId: "ses_1" } }],
        machines: [],
        note: "",
      }),
    ],
    [
      "vibest.project-tabs",
      JSON.stringify({ byProject: { p: { entries: [{ machine: "local", sessionId: "ses_1" }] } } }),
    ],
    [
      "vibest.new-action",
      JSON.stringify({ kind: "agent", projectKey: "p", place: { projectId: "p", machine: "local" }, harness: "pi" }),
    ],
    ["vibest.project-archive-action", JSON.stringify({ kind: "archive-project", projectKey: "p" })],
  ])

  const stored = new Map(legacy)
  const frames = [stream(connected(LOCAL))]

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? new Promise(() => undefined),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [], cursor: {} }),
    read: (key) => stored.get(key) ?? "",
    write: (key, value) => {
      stored.set(key, value)
    },
    lists: async () => ({ projects: [], sessions: [], statuses: [], harnesses: [] }),
  }

  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined }, notify: () => undefined }
  const feed = new VibestFeed(host, () => undefined)

  expect(feed.state.sessions).toEqual([])
  feed.start(cx as never)
  await expect.poll(() => feed.state.note).toBe("")
  feed.stop()
  expect(viewOf(host.read(STATE), "")).toMatchObject({
    localEnvironmentId: LOCAL,
    projects: [],
    sessions: [],
    environments: [],
  })
  expect(VIEW.projectTabs.parse(host.read(VIEW.projectTabs.key))).toEqual({ byProject: {} })

  for (const [key, value] of legacy) expect(stored.get(key)).toBe(value)
})

it("does not apply the lists a read of a dropped connection answers after the next connection read its own", async () => {
  const retries: Array<(cx: FakeContext) => void> = []
  const answers: Array<(lists: Lists) => void> = []
  const reads = [[stream(connected(LOCAL)), null], [stream(connected(LOCAL))]]

  const socket = (bytes: Array<Uint8Array | null>): Socket => ({
    write: async () => undefined,
    read: () => (bytes.length > 0 ? Promise.resolve(bytes.shift()!) : new Promise(() => undefined)),
    close: () => undefined,
  })

  const host: FeedHost = {
    server: async () => ({ url: "http://127.0.0.1:1000", port: 1000, token: "t" }),
    connect: async () => socket(reads.shift()!),
    inventory: async () => ({ environmentId: LOCAL, data: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    lists: () => new Promise((resolve) => void answers.push(resolve)),
  }

  const cx: FakeContext = {
    spawn: (task) => void task(cx),
    timer: { after: (_ms, again) => void retries.push(again) },
    notify: () => undefined,
  }

  const feed = new VibestFeed(host, () => undefined)
  const lists = (title: string): Lists => ({ projects: [], sessions: [SESSION(title)], statuses: [], harnesses: [] })

  feed.start(cx as never)
  await expect.poll(() => retries.length).toBe(1)
  retries.shift()!(cx)
  await expect.poll(() => answers.length).toBe(2)
  answers[1]!(lists("new"))
  await expect.poll(() => feed.state.sessions.map((s) => s.session.title)).toEqual(["new"])
  answers[0]!(lists("old"))

  for (let tick = 0; tick < 5; tick += 1) await Promise.resolve()
  feed.stop()

  expect(feed.state.sessions.map((s) => s.session.title)).toEqual(["new"])
})

it("reads a peer's lists again while a session's terminal there is not yet placed here, until it is", async () => {
  const timers: Array<(cx: FakeContext) => void> = []
  const frames = [stream(connected(MINI), connected(LOCAL))]

  const peer = {
    ...environmentOf(MINI, "mac-mini", "connected"),
    here: [{ runtime: "hc", visible: true, as: "mac-mini" }],
  }

  const away = { runtime: "hc", environmentId: MINI, target: { address: "t1" } } as const
  const placed = { runtime: "hc", target: { address: "mac-mini/t1" } } as const
  const answers = [away, away, placed]

  let reads = 0

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? new Promise(() => undefined),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [peer], cursor: {} }),
    read: () => "",
    write: () => undefined,
    lists: async (environmentId) => {
      if (environmentId !== MINI) return { projects: [], sessions: [], statuses: [], harnesses: [] }

      const terminal = answers[Math.min(reads++, answers.length - 1)]!

      return {
        projects: [],
        sessions: [sessionOf({ sessionId: "m1", environmentId: MINI, terminal }).session],
        statuses: [],
        harnesses: [],
      }
    },
  }

  const cx: FakeContext = {
    spawn: (task) => void task(cx),
    timer: { after: (_ms, again) => void timers.push(again) },
    notify: () => undefined,
  }

  const feed = new VibestFeed(host, () => undefined)
  const address = () => feed.state.sessions.find((s) => s.session.sessionId === "m1")?.session.terminal

  feed.start(cx as never)
  await expect.poll(() => address()).toEqual(away)

  for (const expected of [away, placed]) {
    await expect.poll(() => timers.length).toBe(1)
    timers.shift()!(cx)
    await expect.poll(() => address()).toEqual(expected)
  }

  feed.stop()

  expect(reads).toBe(3)
  expect(timers).toEqual([])
})
