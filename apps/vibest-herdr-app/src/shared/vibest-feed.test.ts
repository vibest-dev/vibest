import type { Socket } from "net"

import { expect, it } from "vitest"

import { VibestFeed, type FeedHost } from "./vibest-feed.ts"
import type { Lists } from "./watch-state.ts"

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

const SESSION = (title: string) =>
  JSON.parse(
    `{"sessionId":"s1","projectId":"p1","parentSessionId":null,"title":"${title}","agent":"general","harness":"pi",` +
      `"provider":null,"model":null,"runtime":"hc","directory":"/r","terminal":null,"to":[],"task":null,"execution":null,` +
      `"state":"idle","createdAt":1,"activeAt":5}`,
  )

const stream = (...events: string[]) =>
  new TextEncoder().encode(
    `HTTP/1.0 200 OK\r\ncontent-type: text/event-stream\r\n\r\n${events.map((e) => `data: ${e}\n\n`).join("")}`,
  )

it("does not apply the lists a read of a dropped connection answers after the next connection read its own", async () => {
  const retries: Array<(cx: FakeContext) => void> = []
  const answers: Array<(lists: Lists) => void> = []
  const connected = '{"type":"server.connected","eventId":"evt_1","createdAt":1,"data":{"stream":"s"}}'
  const reads = [[stream(connected), null], [stream(connected)]]

  const socket = (bytes: Array<Uint8Array | null>): Socket => ({
    write: async () => undefined,
    read: () => (bytes.length > 0 ? Promise.resolve(bytes.shift()!) : new Promise(() => undefined)),
    close: () => undefined,
  })

  const host: FeedHost = {
    server: async () => ({ url: "http://127.0.0.1:1000", port: 1000, token: "t" }),
    connect: async () => socket(reads.shift()!),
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
