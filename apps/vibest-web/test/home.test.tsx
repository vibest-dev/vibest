import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { EXPIRED } from "../src/live.ts"
import { latestReply } from "../src/views/project.tsx"
import { ASK, ask, connected, issue, issueUpdated, LOCAL, PROJECT, recorded, RUNNER, sessions } from "./fixtures.ts"
import { mount } from "./harness.tsx"

const mounted: Array<ReturnType<typeof mount>> = []

const open = (path: string, answers?: Map<string, object>) => {
  const app = mount(path, answers)

  mounted.push(app)

  return app
}

afterEach(async () => {
  for (const app of mounted.splice(0)) await app.done()
})

const waitForConnection = async (app: ReturnType<typeof mount>, count = 1) =>
  waitFor(() => expect(app.connections.length).toBe(count))

const sectionOf = (text: string): string => {
  const sections = ["Waiting for you", "Ready to review", "Working"]
  const page = document.body.textContent ?? ""
  const at = page.indexOf(text)

  return sections.filter((label) => page.indexOf(label) !== -1 && page.indexOf(label) < at).at(-1) ?? "none"
}

describe("Home", () => {
  it("puts asks and stuck sessions under Waiting for you, in-review issues under Ready to review, running sessions under Working", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Approve the web UI spec?")
    await screen.findByText("Runner")
    expect(sectionOf("Approve the web UI spec?")).toBe("Waiting for you")
    expect(sectionOf("Stuck helper is waiting for you")).toBe("Waiting for you")
    expect(sectionOf("I-2 Web UI spec")).toBe("Ready to review")
    expect(sectionOf("Runner")).toBe("Working")
    expect(screen.getAllByText("2 waiting for you").length).toBeGreaterThan(0)
    expect(screen.queryByText("Spec writer", { selector: "[data-slot=text]" })).toBeNull()
  })

  it("answers an ask through attention.resolve with the reply, for that project and machine", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))

    const ask = (await screen.findByText("Approve the web UI spec?")).closest("[data-slot=alert]")

    await userEvent.type(within(ask as HTMLElement).getByLabelText("Reply"), "Yes, go ahead")
    await userEvent.click(within(ask as HTMLElement).getByRole("button", { name: "Reply" }))

    await waitFor(() => expect(app.calls.filter((c) => c.route === "POST /api/attention/resolve")).toHaveLength(1))
    const call = app.calls.find((c) => c.route === "POST /api/attention/resolve")!

    expect(call.body).toEqual({ attentionId: ASK, message: "Yes, go ahead" })
    expect(call.headers["vibest-project-id"]).toBe(PROJECT)
    expect(call.headers["vibest-environment-id"]).toBe(LOCAL)
    expect(call.headers["vibest-protocol"]).toBeDefined()
  })

  it("moves an issue into Ready to review when issue.updated says so", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("Runner")
    expect(screen.queryByText("I-1 Live state")).toBeNull()

    app.push(issueUpdated(2, { ...issue(1, "Live state", "in_review", RUNNER), updatedAt: 2 }))

    await screen.findByText("I-1 Live state")
    expect(sectionOf("I-1 Live state")).toBe("Ready to review")
  })

  it("shows reconnecting when the stream fails, subscribes again and re-reads", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("Runner")

    const reads = (route: string) => app.calls.filter((c) => c.route === route).length
    const before = { projects: reads("GET /api/project"), attention: reads("GET /api/attention") }

    app.drop()
    await screen.findByText("Reconnecting to vibest…")
    await waitForConnection(app, 2)
    app.push(connected(2))

    await waitFor(() => expect(reads("GET /api/project")).toBe(before.projects + 1))
    await waitFor(() => expect(reads("GET /api/attention")).toBe(before.attention + 1))
    await waitFor(() => expect(screen.queryByText("Reconnecting to vibest…")).toBeNull())
  })

  it("offers only Dismiss for an item no session asked", async () => {
    const answers = recorded()

    const personal = {
      ...ask,
      attentionId: "att_000000000009TestTestTestTe",
      sessionId: null,
      summary: "Renew the domain",
    }

    answers.set("GET /api/attention", { data: [personal], cursor: {} })
    const app = open("/", answers)

    await waitForConnection(app)
    app.push(connected(1))

    const item = (await screen.findByText("Renew the domain")).closest("[data-slot=alert]") as HTMLElement

    expect(within(item).queryByLabelText("Reply")).toBeNull()
    expect(within(item).getByRole("button", { name: "Dismiss" })).toBeDefined()
  })

  it("can open the sidebar from the top bar", async () => {
    open("/")

    expect(await screen.findByRole("button", { name: "Toggle Sidebar" })).toBeDefined()
  })

  it("closes the narrow-layout sidebar drawer after choosing a link", async () => {
    const narrow = vi
      .spyOn(window, "matchMedia")
      .mockImplementation(
        (query) =>
          Object.assign(new EventTarget(), { matches: query.includes("max-width"), media: query }) as MediaQueryList,
      )

    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))

    await userEvent.click(await screen.findByRole("button", { name: "Toggle Sidebar" }))

    const drawer = await screen.findByRole("dialog")

    const link = within(drawer)
      .getAllByRole("link")
      .find((a) => a.getAttribute("href")?.includes(PROJECT))

    await userEvent.click(link as HTMLElement)

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    narrow.mockRestore()
  })

  it("says Nothing needs you once for a quiet project", async () => {
    const quiet = recorded()

    quiet.set("GET /api/session", { data: [], cursor: {}, environments: [] })
    quiet.set("GET /api/attention", { data: [], cursor: {} })
    quiet.set("GET /api/issue", { data: [], cursor: {} })

    for (const path of ["/", `/p/${PROJECT}`]) {
      const app = open(path, quiet)

      await waitForConnection(app)
      app.push(connected(1))
      await screen.findByText("Nothing needs you")
      expect(screen.getAllByText(/Nothing needs you/).length).toBe(1)
      await app.done()
      mounted.splice(0)
    }
  })

  it("says the session expired on a 401 and stops", async () => {
    const app = open("/")

    app.status.code = 401
    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText(EXPIRED)
  })
})

describe("Project", () => {
  it("shows the same sections on Overview", async () => {
    const app = open(`/p/${PROJECT}`)

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Approve the web UI spec?")
    expect(sectionOf("I-2 Web UI spec")).toBe("Ready to review")
  })

  it("lists agents with the busy ones first and folds the finished ones", async () => {
    const app = open(`/p/${PROJECT}/agents`)

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Stuck helper")
    const titles = [...document.querySelectorAll("[data-slot=card-title]")].map((el) => el.textContent)

    expect(titles).toEqual(["Stuck helper", "Spec writer", "Runner"])
    expect(screen.getByText("Finished (1)")).toBeDefined()
  })

  it("shows a session's last summary after a reload, and a live reply only when it is newer", async () => {
    const app = open(`/p/${PROJECT}/agents`)

    await waitForConnection(app)
    app.push(connected(1))

    expect(await screen.findByText("“Rebased onto main”")).toBeDefined()

    const runner = sessions.find((s) => s.sessionId === RUNNER)!

    const live = (created: number) => ({
      environmentId: LOCAL,
      sessionId: RUNNER,
      reply: { id: "evt_x", created, reply: "Tests pass" },
    })

    expect(latestReply(runner, live(10))).toBe("Rebased onto main")
    expect(latestReply(runner, live(20))).toBe("Tests pass")
    expect(latestReply({ ...runner, execution: null }, undefined)).toBeNull()
  })

  it("shows not found with a way home for a request that is no longer open", async () => {
    const app = open(`/p/${PROJECT}/attention/att_000000000009TestTestTestTe`)

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("This request was answered or dismissed, or it doesn't exist.")
    expect(screen.getByRole("link", { name: "Back to Home" })).toBeDefined()
    expect(screen.queryByText("Approve the web UI spec?")).toBeNull()
  })

  it("shows not found for an unknown project", async () => {
    const app = open("/p/prj_000000000009TestTestTestTe")

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Not found")
  })
})
