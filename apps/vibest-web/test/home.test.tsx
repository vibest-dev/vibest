import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"

import { EXPIRED } from "../src/live.ts"
import { ASK, connected, issue, issueUpdated, LOCAL, PROJECT, RUNNER } from "./fixtures.ts"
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

  it("shows not found for an unknown project", async () => {
    const app = open("/p/prj_000000000009TestTestTestTe")

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Not found")
  })
})
