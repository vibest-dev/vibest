import { screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { connected, issue, LOCAL, PEER, peer, PROJECT, recorded, sessions } from "./fixtures.ts"
import { mount } from "./harness.tsx"

const mounted: Array<ReturnType<typeof mount>> = []

afterEach(async () => {
  for (const app of mounted.splice(0)) await app.done()
})

describe("Issue detail on another machine", () => {
  it("links an archived agent's issue chip on an m1-only issue back to m1", async () => {
    const answers = recorded()
    const gone = { ...sessions[3]!, sessionId: "ses_000000000010TestTestTestTe", environmentId: PEER, title: "Gone" }

    const only = {
      ...issue(7, "Only on m1", "todo", gone.sessionId),
      sessions: [{ environmentId: PEER, sessionId: gone.sessionId }],
    }

    answers.set("GET /api/environment", { environmentId: LOCAL, data: [peer], guests: [], cursor: {} })
    answers.set(`GET /api/issue@${PEER}`, { data: [only], cursor: {} })
    answers.set(`GET /api/issue/${only.issueId}`, { issue: only, sessions: [{ ...gone, state: "archived" }] })

    const app = mount(`/p/${PROJECT}/issues/${only.issueId}?env=${PEER}`, answers)

    mounted.push(app)
    await waitFor(() => expect(app.connections.length).toBe(1))
    app.push(connected(1))
    app.push(connected(2, PEER))

    const tile = (await screen.findByRole("link", { name: "Gone" })).closest("[data-slot=tile]") as HTMLElement

    expect(within(tile).getByRole("link", { name: /I-7/ }).getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${only.issueId}?env=${PEER}`,
    )
  })
})
