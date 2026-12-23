import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { EventStream } from "@vibest/schema/event-stream"
import { Schema } from "effect"
import { describe, expect, it, vi } from "vitest"

import { invalidateFor, issueKey, queueKey, sessionKey } from "../src/queries.ts"

const connected = (environmentId: string) =>
  Schema.decodeUnknownSync(EventStream.Item)({
    eventId: "evt_000000000002TestTestTestTe",
    createdAt: 1,
    environmentId,
    type: "server.connected",
    data: { stream: "again" },
  })

const SESSION = "ses_aaaaaaaaaaaa0000000000000A"

const delivered = (environmentId: string) =>
  Schema.decodeUnknownSync(EventStream.Item)({
    eventId: "evt_000000000003TestTestTestTe",
    createdAt: 1,
    environmentId,
    type: "session.inbox.delivered",
    durable: { aggregateId: SESSION, seq: 1, version: 1 },
    data: { sessionId: SESSION, messageId: 7, recipientExecutionId: 2 },
  })

const watched = (client: QueryClient, queryKey: readonly string[]) => {
  const reads = { count: 0 }
  const observer = new QueryObserver(client, { queryKey, queryFn: () => ++reads.count, staleTime: Infinity })

  observer.subscribe(() => undefined)

  return { observer, reads }
}

const M1 = "11111111-1111-4111-8111-111111111111"
const M2 = "22222222-2222-4222-8222-222222222222"

describe("invalidateFor", () => {
  it("re-reads open issue and session details of the machine that reconnected", async () => {
    const client = new QueryClient()
    const issue = watched(client, issueKey(M1, "iss_1"))
    const session = watched(client, sessionKey(M1, "ses_1"))
    const other = watched(client, sessionKey(M2, "ses_2"))

    await vi.waitFor(() =>
      expect([issue, session, other].map((each) => each.observer.getCurrentResult().data)).toEqual([1, 1, 1]),
    )

    invalidateFor(client)(connected(M1))

    await vi.waitFor(() =>
      expect([issue.observer.getCurrentResult().data, session.observer.getCurrentResult().data]).toEqual([2, 2]),
    )
    expect(other.reads.count).toBe(1)
  })

  it("re-reads what waits for a session when it gets a message", async () => {
    const client = new QueryClient()
    const queue = watched(client, queueKey(M1, SESSION))
    const session = watched(client, sessionKey(M1, SESSION))

    await vi.waitFor(() => expect(queue.observer.getCurrentResult().data).toBe(1))

    invalidateFor(client)(delivered(M1))

    await vi.waitFor(() => expect(queue.observer.getCurrentResult().data).toBe(2))
    expect(session.reads.count).toBe(1)
  })
})
