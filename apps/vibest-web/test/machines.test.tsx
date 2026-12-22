import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"

import {
  ask,
  automation,
  connected,
  environmentUpdated,
  issue,
  PEER,
  peer,
  PROJECT,
  RUNNER,
  withPeer,
} from "./fixtures.ts"
import { type Call, mount, type MountOptions } from "./harness.tsx"

const mounted: Array<ReturnType<typeof mount>> = []

const open = (path: string, answers?: Map<string, object>, options?: MountOptions) => {
  const app = mount(path, answers, options)

  mounted.push(app)

  return app
}

afterEach(async () => {
  for (const app of mounted.splice(0)) await app.done()
})

const waitForConnection = async (app: ReturnType<typeof mount>) => waitFor(() => expect(app.connections.length).toBe(1))

const onPeer = (call: Call) => call.headers["vibest-environment-id"] === PEER

describe("Several machines", () => {
  it("holds one request at a time for a machine that stops answering and gives it back, so other tabs still connect", async () => {
    const app = open("/", withPeer(), { hangs: onPeer, readTimeout: "30 millis" })

    await waitForConnection(app)
    app.push(connected(1))
    app.push(connected(2, PEER))

    await screen.findByText("Approve the web UI spec?")
    await waitFor(() => expect(app.hanging.ended).toBeGreaterThanOrEqual(2))
    expect(app.hanging.most).toBe(1)
  })
})

const onTwo = () => {
  const answers = withPeer()

  answers.set(`GET /api/session@${PEER}`, { data: [], cursor: {}, environments: [] })
  answers.set(`GET /api/session/status@${PEER}`, {})
  answers.set(`GET /api/attention@${PEER}`, { data: [], cursor: {} })
  answers.set(`GET /api/issue@${PEER}`, { data: [issue(7, "Only on m1", "todo", RUNNER)], cursor: {} })

  return answers
}

describe("A machine that disconnects", () => {
  it("keeps its requests and automations, marked, with no way to answer or pause them", async () => {
    const answers = onTwo()

    answers.set(`GET /api/attention@${PEER}`, {
      data: [{ ...ask, attentionId: "att_000000000009TestTestTestTe", summary: "Peer ask?" }],
      cursor: {},
    })
    answers.set(`GET /api/automation@${PEER}`, {
      data: [{ ...automation, automationId: "aut_000000000009TestTestTestTe", name: "Peer gate" }],
      cursor: {},
    })

    let failing = false
    const app = open("/automation", answers, { dropUnused: true, hangs: (call) => failing && onPeer(call) })

    await waitForConnection(app)
    app.push(connected(1))
    app.push(connected(2, PEER))
    await screen.findByText("Peer gate")
    await userEvent.click(screen.getByRole("link", { name: "Attention" }))

    const card = (await screen.findByText("Peer ask?")).closest("[role=alert]") as HTMLElement

    expect(within(card).getByRole("textbox", { name: "Reply" }).hasAttribute("disabled")).toBe(false)
    failing = true
    app.push(environmentUpdated(3, { ...peer, status: "unreachable" }))
    expect(await within(card).findByText("disconnected")).toBeDefined()
    expect(within(card).getByRole("textbox", { name: "Reply" }).hasAttribute("disabled")).toBe(true)
    expect(within(card).getByRole("button", { name: "Dismiss" }).hasAttribute("disabled")).toBe(true)

    await userEvent.click(screen.getByRole("link", { name: "Automation" }))

    const tile = (await screen.findByText("Peer gate")).closest("[data-slot=tile]") as HTMLElement

    expect(within(tile).getByText("disconnected")).toBeDefined()
    expect(within(tile).getByRole("button", { name: "Pause" }).hasAttribute("disabled")).toBe(true)
  })
})

describe("Machines in the sidebar", () => {
  it("lists every project once under Projects, with no section per machine", async () => {
    const app = open("/", onTwo())

    await waitForConnection(app)
    app.push(connected(1))
    app.push(connected(2, PEER))

    await waitFor(() =>
      expect(app.calls.some((c) => c.route === "GET /api/project" && c.headers["vibest-environment-id"] === PEER)).toBe(
        true,
      ),
    )
    const sidebar = document.querySelector("[data-slot=sidebar]") as HTMLElement
    const labels = [...sidebar.querySelectorAll("[data-sidebar=group-label]")].map((l) => l.textContent)

    expect(labels).toEqual(["Projects"])
    expect(within(sidebar).queryByText("m1")).toBeNull()
    expect(within(sidebar).queryByText("This computer")).toBeNull()
    const list = sidebar.querySelector("[data-sidebar=content]") as HTMLElement
    const rows = within(list).getAllByRole("link", { name: "vibest" })

    expect(rows).toHaveLength(1)
    expect(rows[0]!.getAttribute("href")).toBe(`/p/${PROJECT}`)
    expect(within(list).getByLabelText("Also on m1")).toBeDefined()
  })

  it("merges the project's issues from every machine, so an issue only on m1 opens on m1", async () => {
    const app = open(`/p/${PROJECT}/issues`, onTwo())

    await waitForConnection(app)
    app.push(connected(1))
    app.push(connected(2, PEER))

    const only = await screen.findByRole("link", { name: /Only on m1/ })

    expect(only.getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${issue(7, "Only on m1", "todo", RUNNER).issueId}?env=${PEER}`,
    )
    expect(within(only).getByText("m1")).toBeDefined()
    expect(within(screen.getByRole("link", { name: /Live state/ })).queryByText("m1")).toBeNull()
    expect(screen.getByRole("link", { name: "Issues 3" })).toBeDefined()
  })
})
