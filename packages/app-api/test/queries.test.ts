import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { EventStream } from "@vibest/schema/event-stream"
import type { Session } from "@vibest/schema/session"
import { Schema } from "effect"
import { describe, expect, it, vi } from "vitest"

import { DEMO } from "../src/demo-data.ts"
import { demoSession } from "../src/demo-story.ts"
import { endedKey, invalidateFor, issueKey, sessionKey } from "../src/queries.ts"

const item = Schema.decodeUnknownSync(EventStream.Item)

const SENT = { eventId: "evt_000000000002TestTestTestTe", createdAt: 1 }

const connected = (environmentId: string) =>
  item({ ...SENT, environmentId, type: "server.connected", data: { stream: "again" } })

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

  it("keeps the list of ended agents by its events, without reading it again", () => {
    const client = new QueryClient()
    const hear = invalidateFor(client)
    const place = { environmentId: M1, projectId: DEMO.vibest, directory: "/shop" }
    const first = demoSession(DEMO.flags, place, "Rename the flags", { state: "stopped" })
    const second = demoSession(DEMO.docs, place, "Docs", { state: "stopped" })
    const names = () => client.getQueryData<readonly Session.Info[]>(endedKey(M1))?.map(({ title }) => title)

    client.setQueryData(endedKey(M1), [first])
    hear(
      item({ ...SENT, environmentId: M1, type: "session.updated", data: { session: { ...second, state: "running" } } }),
    )
    expect(names()).toEqual(["Rename the flags"])
    hear(item({ ...SENT, environmentId: M1, type: "session.updated", data: { session: second } }))
    expect(names()).toEqual(["Rename the flags", "Docs"])
    hear(
      item({
        ...SENT,
        environmentId: M1,
        type: "session.removed",
        data: { sessionId: DEMO.flags, projectId: DEMO.vibest },
      }),
    )
    expect(names()).toEqual(["Docs"])
  })
})
