import type { Socket } from "net"

import { expect, it } from "vitest"

import { VibestFeed, type FeedHost } from "./vibest-feed.ts"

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
