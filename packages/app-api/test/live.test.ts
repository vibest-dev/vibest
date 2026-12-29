import { EndpointNotFound } from "@vibest/schema/error"
import type { EventStream } from "@vibest/schema/event-stream"
import { describe, expect, it, vi } from "vitest"

import type { Api } from "../src/api.ts"
import { problemOf } from "../src/connection-problem.ts"
import { LiveStore } from "../src/live.ts"

const ID = "00000000-0000-4000-8000-000000000001"

const connected = { type: "server.connected", environmentId: ID, data: { stream: "s1" } } as EventStream.Item

const apiOf = (follow: Api["follow"]): Api => ({
  ...({} as Api),
  follow,
  inventory: async () => ({ environmentId: ID, data: [] }),
  lists: async () => ({ projects: [], sessions: [], statuses: [], harnesses: [] }),
})

const untilAborted = (signal: AbortSignal) =>
  new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))))

const place = { name: "mini", url: "https://mini.tail1.ts.net" }

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe("the live connection", () => {
  it("closes its stream while the app is away and opens a new one at once when it is back", async () => {
    let opened = 0

    const live = new LiveStore(
      apiOf((each, signal) => {
        opened += 1
        each(connected)

        return untilAborted(signal)
      }),
      60_000,
    )

    void live.start()
    await settle()
    expect([opened, live.getSnapshot().localEnvironmentId]).toEqual([1, ID])

    live.pause()
    await settle()
    expect(opened).toBe(1)

    live.resume()
    await settle()
    expect(opened).toBe(2)
    live.stop()
  })

  it("tries less often while a computer sleeps, and at once when the app is back", async () => {
    vi.useFakeTimers()
    let tried = 0

    const live = new LiveStore(
      apiOf(() => {
        tried += 1

        return Promise.reject(new Error("The request timed out."))
      }),
      10,
      undefined,
      undefined,
      40,
    )

    void live.start()
    await vi.advanceTimersByTimeAsync(75)
    expect(tried).toBe(4)
    await vi.advanceTimersByTimeAsync(80)
    expect(tried).toBe(6)

    live.pause()
    await vi.advanceTimersByTimeAsync(200)
    expect(tried).toBe(6)
    live.resume()
    await vi.advanceTimersByTimeAsync(1)
    expect(tried).toBe(7)
    live.stop()
    vi.useRealTimers()
  })

  it("starts anew at once when the network is back, and leaves a connection that works alone", async () => {
    vi.useFakeTimers()
    let tried = 0

    const live = new LiveStore(
      apiOf((each, signal) => {
        tried += 1

        if (tried === 1) return untilAborted(signal)
        each(connected)

        return untilAborted(signal)
      }),
      60_000,
    )

    void live.start()
    await vi.advanceTimersByTimeAsync(1)
    live.retry()
    await vi.advanceTimersByTimeAsync(1)
    expect([tried, live.getSnapshot().localEnvironmentId]).toEqual([2, ID])
    live.retry()
    await vi.advanceTimersByTimeAsync(1)
    expect(tried).toBe(2)
    live.stop()
    vi.useRealTimers()
  })

  it("follows a session again after a lost connection, but not when the Vibest does not know the call", async () => {
    vi.useFakeTimers()
    let tried = 0

    const live = new LiveStore(
      apiOf(() => {
        tried += 1

        return Promise.reject(
          tried < 3 ? new Error("the stream ended") : new EndpointNotFound({ method: "GET", path: "/api/event" }),
        )
      }),
      10,
    )

    live.hear({ sessionId: "ses_000000000001TestTestTestTe", environmentId: ID }, () => undefined)
    await vi.advanceTimersByTimeAsync(100)
    expect(tried).toBe(3)
    live.stop()
    vi.useRealTimers()
  })

  it("reads the lists again when the person pulls the page down", async () => {
    let read = 0

    const live = new LiveStore({
      ...apiOf((each, signal) => {
        each(connected)

        return untilAborted(signal)
      }),
      lists: async () => {
        read += 1

        return { projects: [], sessions: [], statuses: [], harnesses: [] }
      },
    })

    void live.start()
    await settle()
    expect(read).toBe(1)
    await live.refresh()
    expect(read).toBe(2)
    live.stop()
  })

  it("names the problem while it cannot connect, and drops it once it can", async () => {
    let reachable = false

    const live = new LiveStore(
      apiOf((each, signal) => {
        if (!reachable) return Promise.reject(new Error("The request timed out."))
        each(connected)

        return untilAborted(signal)
      }),
      1,
      undefined,
      (failure) => problemOf(failure, place),
    )

    void live.start()
    await settle()
    expect(live.problem?.type).toBe("asleep")

    reachable = true
    await settle()
    expect(live.problem).toBeNull()

    live.signedOut()
    expect(live.problem?.type).toBe("signed_out")
    expect(live.abort.signal.aborted).toBe(true)
  })
})
