import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { SessionSearch } from "@vibest/app-api/api"
import { afterEach, describe, expect, it } from "vitest"

import { connected, LOCAL, PEER, PROJECT, recorded, RUNNER, say, text, transcriptPage } from "./fixtures.ts"
import { mount } from "./harness.tsx"

const TRANSCRIPT = `GET /api/experimental/session/${RUNNER}/transcript`

const SEARCH = "GET /api/experimental/session/search?query=enospc"

const hit = {
  environmentId: LOCAL,
  sessionId: RUNNER,
  title: "Runner",
  projectId: PROJECT,
  projectDirectory: "/work/vibest",
  messageId: "m2",
  saidBy: "user",
  saidAt: 1,
  text: "It fails:\nError: ENOSPC",
} as const

const answer = (more: { data?: []; unread?: number; unanswered?: SessionSearch["unanswered"][number][] }) => ({
  data: [hit],
  cursor: {},
  unread: 0,
  unanswered: [],
  ...more,
})

const mounted: Array<ReturnType<typeof mount>> = []

const open = async (path: string, answers: Map<string, object>) => {
  const app = mount(path, answers)

  mounted.push(app)
  await waitFor(() => expect(app.connections.length).toBe(1))
  app.push(connected(1))

  return app
}

afterEach(async () => {
  for (const app of mounted.splice(0)) await app.done()
})

describe("Search", () => {
  it("shows who said it and the lines around it, and opens the conversation at that message", async () => {
    const answers = recorded()

    answers.set(SEARCH, answer({}))
    answers.set(TRANSCRIPT, transcriptPage([say("m9", "assistant", text("Fixed."))], { before: "m9", after: "m9" }))
    answers.set(
      `${TRANSCRIPT}?before=m9&limit=500`,
      transcriptPage([say("m1", "assistant", text("Hello")), say("m2", "user", text("It fails:\nError: ENOSPC"))], {}),
    )
    const app = await open("/", answers)

    await userEvent.click(await screen.findByRole("link", { name: "Search" }))
    await userEvent.type(await screen.findByLabelText("Search conversations"), "enospc{Enter}")

    const found = await screen.findByRole("link", { name: /Runner/ })

    expect(found.textContent).toContain("Error: ENOSPC")
    expect(found.textContent).toContain("You")
    await userEvent.click(found)

    await screen.findByText("Fixed.")
    await waitFor(() => expect(document.getSelection()?.toString()).toBe("ENOSPC"))
    expect(app.calls.filter((c) => c.route === TRANSCRIPT).map((c) => c.search)).toEqual(["", "?before=m9&limit=500"])
  })

  it("names a machine that did not answer and says how much is still to be read", async () => {
    const answers = recorded()

    answers.set(
      SEARCH,
      answer({
        data: [],
        unread: 12,
        unanswered: [{ environmentId: PEER, name: "mini", message: "mini is unreachable" }],
      }),
    )
    await open("/search?query=enospc", answers)

    await screen.findByText(/Not searched: mini/)
    expect(screen.getByText(/12 older conversations/)).toBeDefined()
    expect(screen.getByText("Nothing found")).toBeDefined()
  })
})
