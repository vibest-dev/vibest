import { cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { EXPIRED } from "@vibest/app-api/live"
import { afterEach, describe, expect, it, vi } from "vitest"

import { latestReply } from "../src/views/project.tsx"
import {
  ASK,
  ask,
  ASKER,
  attentionUpdated,
  AUTOMATION,
  automation,
  automationRemoved,
  automationUpdated,
  connected,
  FINISHER,
  issue,
  issues,
  issueUpdated,
  LOCAL,
  PEER,
  PROJECT,
  project,
  recorded,
  RUNNER,
  say,
  sessions,
  sessionUpdated,
  statuses,
  text,
  messagePage,
  withPeer,
} from "./fixtures.ts"
import { type Call, mount, type MountOptions, NO_CONTENT } from "./harness.tsx"

const mounted: Array<ReturnType<typeof mount>> = []

const open = (path: string, answers?: Map<string, object>, options?: MountOptions) => {
  const app = mount(path, answers, options)

  mounted.push(app)

  return app
}

afterEach(async () => {
  for (const app of mounted.splice(0)) await app.done()
})

const waitForConnection = async (app: ReturnType<typeof mount>, count = 1) =>
  waitFor(() => expect(app.connections.length).toBe(count))

const sectionOf = (text: string): string => {
  const sections = ["Waiting for you", "Ready to review"]
  const page = document.body.textContent ?? ""
  const at = page.indexOf(text)

  return sections.filter((label) => page.indexOf(label) !== -1 && page.indexOf(label) < at).at(-1) ?? "none"
}

describe("Home and Overview", () => {
  it("opens the project at / and shows asks and stuck sessions under Waiting for you, in-review issues under Ready to review", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Approve the web UI spec?")
    expect(sectionOf("Approve the web UI spec?")).toBe("Waiting for you")
    expect(sectionOf("Stuck helper is waiting for you")).toBe("Waiting for you")
    expect(sectionOf("I-2 Web UI spec")).toBe("Ready to review")
    expect(screen.getAllByText("2 waiting for you")).toHaveLength(1)
    expect(screen.queryByText("Runner")).toBeNull()
    expect(screen.getByRole("link", { name: "2 open issues" }).getAttribute("href")).toBe(`/p/${PROJECT}/issues`)
    expect(screen.getByRole("link", { name: /Overview/ }).getAttribute("aria-current")).toBe("page")
    expect(screen.getByRole("link", { name: "Agents 4" })).toBeDefined()
    expect(screen.getByRole("link", { name: "Issues 2" })).toBeDefined()
  })

  it("lists each project in the sidebar with its status, and collapsing hides it while the logo and toggle stay", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Needs you")
    const rows = [...document.querySelectorAll<HTMLElement>("[data-sidebar=menu-item]")]
    const row = rows.find((li) => li.querySelector("[data-thing=project]"))!

    expect(row.textContent).toContain("vibest")
    expect(within(row).getByText("Needs you")).toBeDefined()
    expect(rows.map((li) => li.textContent).slice(0, 2)).toEqual(["Automation", "Attention1"])
    expect(screen.getByRole("button", { name: "Add project" })).toBeDefined()

    const header = document.querySelector("[data-sidebar=header]") as HTMLElement

    expect(within(header).getByRole("link", { name: "vibest" }).getAttribute("href")).toBe("/")
    await userEvent.click(within(header).getByRole("button", { name: "Toggle Sidebar" }))

    const bar = screen.getByRole("banner")

    expect(document.querySelector("[data-slot=sidebar]")?.getAttribute("data-collapsible")).toBe("offcanvas")
    expect(document.querySelector("[data-slot=sidebar-container]")?.hasAttribute("inert")).toBe(true)
    expect(document.querySelector("[data-slot=sidebar-wrapper]")?.className).toMatch(/\bh-svh\b.*\boverflow-hidden\b/)
    expect(document.querySelector("[data-slot=main-scroll] > [data-slot=page]")).not.toBeNull()
    expect(document.querySelector("[data-slot=main-scroll]")?.contains(bar)).toBe(false)
    expect(within(bar).getByRole("link", { name: "vibest" }).getAttribute("href")).toBe("/")
    await userEvent.click(within(bar).getByRole("button", { name: "Toggle Sidebar" }))
    expect(document.querySelector("[data-slot=sidebar]")?.getAttribute("data-state")).toBe("expanded")
    expect(document.querySelector("[data-slot=sidebar-container]")?.hasAttribute("inert")).toBe(false)
    expect(within(bar).queryByRole("link", { name: "vibest" })).toBeNull()
  })

  it("lists every open request on Attention, with reply and dismiss", async () => {
    const app = open("/attention")

    await waitForConnection(app)
    app.push(connected(1))

    const item = (await screen.findByText("Approve the web UI spec?")).closest("[data-slot=alert]") as HTMLElement

    expect(within(item).getByText("From Spec writer")).toBeDefined()
    expect(within(item).getByRole("button", { name: "Dismiss" })).toBeDefined()
    expect(screen.getByText("1 open request")).toBeDefined()
  })

  it("applies automation rows from the stream to the Automation page without reading the list again", async () => {
    const app = open("/automation")

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("PR gate")

    const reads = app.calls.filter((c) => c.route === "GET /api/automation").length

    app.push(automationUpdated(2, { ...automation, name: "Nightly check", updatedAt: 2 }))
    expect(await screen.findByText("Nightly check")).toBeDefined()

    app.push(automationRemoved(3, AUTOMATION))
    await waitFor(() => expect(screen.queryByText("Nightly check")).toBeNull())
    expect(app.calls.filter((c) => c.route === "GET /api/automation")).toHaveLength(reads)
  })

  it("reads the automation list again after a reconnect instead of trusting a row applied to the old one", async () => {
    const answers = recorded()
    const app = open("/automation", answers)

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("PR gate")
    await userEvent.click(screen.getByRole("link", { name: "Attention" }))
    await screen.findByText("1 open request")

    app.drop()
    await waitForConnection(app, 2)
    answers.set("GET /api/automation", { data: [{ ...automation, name: "Nightly check" }], cursor: {} })
    app.push(connected(2))
    app.push(automationUpdated(3, { ...automation, name: "Row only", updatedAt: 3 }))
    await userEvent.click(screen.getByRole("link", { name: "Automation" }))

    expect(await screen.findByText("Nightly check")).toBeDefined()
    expect(screen.queryByText("Row only")).toBeNull()
  })

  it("drops a request from Attention when its attention.updated row says it was resolved", async () => {
    const app = open("/attention")

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("Approve the web UI spec?")

    app.push(attentionUpdated(2, { ...ask, updatedAt: 2, resolvedAt: 2 }))

    await waitFor(() => expect(screen.queryByText("Approve the web UI spec?")).toBeNull())
  })

  it("lists automations and pauses one", async () => {
    const app = open("/automation")

    await waitForConnection(app)
    app.push(connected(1))

    const tile = (await screen.findByText("PR gate")).closest("[data-slot=tile]") as HTMLElement

    expect(within(tile).getByText("active")).toBeDefined()
    expect(within(tile).getByText(/every 5m · 3 runs · last fired · next run in/)).toBeDefined()
    await userEvent.click(within(tile).getByRole("button", { name: "Pause" }))
    await waitFor(() =>
      expect(app.calls.filter((c) => c.route === `POST /api/automation/${AUTOMATION}/pause`)).toHaveLength(1),
    )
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
    await screen.findByText("Approve the web UI spec?")
    expect(screen.queryByText("I-1 Live state")).toBeNull()

    app.push(issueUpdated(2, { ...issue(1, "Live state", "in_review", RUNNER), updatedAt: 2 }))

    await screen.findByText("I-1 Live state")
    expect(sectionOf("I-1 Live state")).toBe("Ready to review")
  })

  it("shows reconnecting when the stream fails, subscribes again and re-reads", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("Approve the web UI spec?")

    const reads = (route: string) => app.calls.filter((c) => c.route === route).length
    const before = { projects: reads("GET /api/project"), attention: reads("GET /api/attention") }

    app.drop()
    await screen.findByText("Reconnecting…")
    await waitForConnection(app, 2)
    app.push(connected(2))

    await waitFor(() => expect(reads("GET /api/project")).toBe(before.projects + 1))
    await waitFor(() => expect(reads("GET /api/attention")).toBe(before.attention + 1))
    await waitFor(() => expect(screen.queryByText("Reconnecting…")).toBeNull())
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

    await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }))
    await userEvent.click((await screen.findByRole("dialog")).querySelector("[data-slot=logo]") as HTMLElement)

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

describe("Project tabs", () => {
  it("lists agents as cards with status, time and issue chips, busy ones first", async () => {
    const app = open(`/p/${PROJECT}/agents`)

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Stuck helper")
    const tiles = [...document.querySelectorAll<HTMLElement>("main [data-slot=tile]")]

    expect(tiles.map((el) => el.querySelector("[data-slot=text]")?.textContent)).toEqual([
      "Stuck helper",
      "Spec writer",
      "Runner",
      "Finisher",
    ])
    expect(within(tiles[2]!).getByText("Working")).toBeDefined()
    expect(within(tiles[2]!).getByText("pi")).toBeDefined()
    expect((await within(tiles[2]!).findByRole("link", { name: "In progress I-1" })).getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${issues[0]!.issueId}`,
    )
  })

  it("folds finished agents into one row when more than one finished", async () => {
    const answers = recorded()
    const later = { ...sessions[3]!, sessionId: "ses_000000000005TestTestTestTe", title: "Second finisher" }

    answers.set("GET /api/session", { data: [...sessions, later], cursor: {}, environments: [] })
    answers.set("GET /api/session/status", {
      ...statuses,
      [later.sessionId]: { ...statuses[FINISHER], sessionId: later.sessionId },
    })
    const app = open(`/p/${PROJECT}/agents`, answers)

    await waitForConnection(app)
    app.push(connected(1))

    const fold = await screen.findByRole("button", { name: "2 finished" })

    expect(fold.getAttribute("aria-expanded")).toBe("false")
    await userEvent.click(fold)
    expect(await screen.findByText("Second finisher")).toBeDefined()
  })

  it("groups open issues by status on the Issues tab", async () => {
    const app = open(`/p/${PROJECT}/issues`)

    await waitForConnection(app)
    app.push(connected(1))

    await screen.findByText("Live state")
    expect(screen.getByText("In review 1")).toBeDefined()
    expect(screen.getByText("In progress 1")).toBeDefined()
    expect(screen.getByRole("link", { name: /Issues/ }).getAttribute("aria-current")).toBe("page")
  })

  it("shows a session's last summary after a reload, and a live reply only when it is newer", async () => {
    const app = open(`/p/${PROJECT}/agents`)

    await waitForConnection(app)
    app.push(connected(1))

    expect(await screen.findByText("Rebased onto main")).toBeDefined()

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

const onPeer = (call: Call) => call.headers["vibest-environment-id"] === PEER

describe("Scrolling", () => {
  it("opens a new page at the top of the main panel and Back restores where it was", async () => {
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("Approve the web UI spec?")

    const panel = document.querySelector<HTMLElement>("[data-slot=main-scroll]")!

    panel.scrollTop = 400
    panel.dispatchEvent(new Event("scroll", { bubbles: true }))
    await userEvent.click(screen.getByRole("link", { name: /Issues/ }))
    await screen.findByText("Web UI spec")
    await waitFor(() => expect(panel.scrollTop).toBe(0))

    app.router.history.back()
    await screen.findByText("Approve the web UI spec?")
    await waitFor(() => expect(panel.scrollTop).toBe(400))
  })
})

describe("Issue detail", () => {
  const withIssue = () => {
    const answers = recorded()
    const review = issues[1]!

    const urls = ["https://github.com/a/b/pull/1", "https://example.com/pr/1"]

    answers.set(`GET /api/issue/${review.issueId}`, {
      issue: { ...review, artifacts: ["artifacts/web-ui.md", ...urls] },
      sessions: [],
    })
    answers.set(`PATCH /api/issue/${review.issueId}`, { ...review, status: "done" })

    return { answers, review, urls }
  }

  it("opens from the Issues list and shows status, the agents on it and its artifacts", async () => {
    const { answers, urls } = withIssue()
    const app = open(`/p/${PROJECT}/issues`, answers)

    await waitForConnection(app)
    app.push(connected(1))
    await userEvent.click(await screen.findByRole("link", { name: /Web UI spec/ }))

    expect((await screen.findByRole("combobox", { name: "Status" })).textContent).toContain("In review")
    expect(screen.getByText("Finisher")).toBeDefined()
    expect(screen.getByText("artifacts/web-ui.md")).toBeDefined()
    expect(urls.map((u) => screen.getByRole("link", { name: u }).getAttribute("href"))).toEqual(urls)
    expect(
      [...document.querySelectorAll("[data-slot=list-row] [data-thing]")].map((el) => el.getAttribute("data-thing")),
    ).toEqual(["markdown", "pull-request-open", "page"])
  })

  it("changes the status", async () => {
    const { answers, review } = withIssue()
    const app = open(`/p/${PROJECT}/issues/${review.issueId}`, answers)

    await waitForConnection(app)
    app.push(connected(1))
    await userEvent.click(await screen.findByRole("combobox", { name: "Status" }))
    await userEvent.click(await screen.findByRole("option", { name: "Done" }))

    await waitFor(() =>
      expect(app.calls.find((c) => c.route === `PATCH /api/issue/${review.issueId}`)?.body).toEqual({ status: "done" }),
    )
  })
})

const replied = (answers: Map<string, object>, sessionId: string, reply: string) =>
  answers.set(
    `GET /api/experimental/session/${sessionId}/message`,
    messagePage([say("m1", "assistant", text(reply))], {}),
  )

describe("Agent page", () => {
  const withAgent = () => {
    const answers = recorded()
    const runner = sessions.find((s) => s.sessionId === RUNNER)!

    answers.set(`GET /api/session/${RUNNER}`, {
      session: { ...runner, task: "Rebase **feat/live** onto main" },
      reply: { executionId: 1, outcome: "completed", text: "Rebased and pushed feat/live", failure: null, endedAt: 15 },
    })
    replied(answers, RUNNER, "Rebased and pushed feat/live")
    answers.set(`POST /api/session/${RUNNER}/send`, { sessionId: RUNNER })
    answers.set(`POST /api/session/${RUNNER}/stop`, { sessionId: RUNNER })
    answers.set(`POST /api/session/${RUNNER}/archive`, {
      sessionId: RUNNER,
      processes: "exited",
      pane: "closed",
      workspace: "none",
      worktree: "removed",
      path: "/work/vibest",
      branches: [],
      reasons: [],
    })

    return answers
  }

  it("opens from an agent tile and shows its status, issue and conversation", async () => {
    const app = open(`/p/${PROJECT}/agents`, withAgent())

    await waitForConnection(app)
    app.push(connected(1))
    await userEvent.click(await screen.findByRole("link", { name: "Runner" }))

    expect(await screen.findByText("Rebased and pushed feat/live")).toBeDefined()
    expect(screen.getByText("Working")).toBeDefined()
    expect(screen.getByRole("link", { name: "In progress I-1" })).toBeDefined()
  })

  it("sends a message, stops and archives the agent", async () => {
    const app = open(`/p/${PROJECT}/agents/${RUNNER}`, withAgent())

    await waitForConnection(app)
    app.push(connected(1))
    await userEvent.type(await screen.findByRole("textbox", { name: "Message" }), "Also run the tests")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() =>
      expect(app.calls.find((c) => c.route === `POST /api/session/${RUNNER}/send`)?.body).toEqual({
        text: "Also run the tests",
        delivery: "queue",
      }),
    )

    await userEvent.click(screen.getByRole("button", { name: "Stop" }))
    await waitFor(() => expect(app.calls.some((c) => c.route === `POST /api/session/${RUNNER}/stop`)).toBe(true))

    await userEvent.click(screen.getByRole("button", { name: "Archive" }))
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Archive" }))
    await waitFor(() => expect(app.calls.some((c) => c.route === `POST /api/session/${RUNNER}/archive`)).toBe(true))
    await waitFor(() => expect(app.router.state.location.pathname).toBe(`/p/${PROJECT}/agents`))
  })
})

describe("Automation detail", () => {
  const withAutomation = () => {
    const answers = recorded()

    answers.set("GET /api/automation", {
      data: [{ ...automation, lastRunAt: 1, lastOutput: "2 PRs green", state: { seen: 2 } }],
      cursor: {},
    })
    answers.set(`POST /api/automation/${AUTOMATION}/run-now`, automation)
    answers.set(`DELETE /api/automation/${AUTOMATION}`, NO_CONTENT)

    return answers
  }

  it("opens from the list and shows trigger, target, prompt, runs, last output and state", async () => {
    const app = open("/automation", withAutomation())

    await waitForConnection(app)
    app.push(connected(1))
    await userEvent.click(await screen.findByRole("link", { name: "PR gate" }))

    expect(await screen.findByText("every 5m")).toBeDefined()
    expect(screen.getByText("No target: the result is kept")).toBeDefined()
    expect(screen.getByText("Check the PR")).toBeDefined()
    expect(screen.getByText("2 PRs green")).toBeDefined()
    expect(screen.getByText(/"seen": 2/)).toBeDefined()
  })

  it("pauses, runs now and removes", async () => {
    const app = open(`/automation/${AUTOMATION}`, withAutomation())

    await waitForConnection(app)
    app.push(connected(1))
    await userEvent.click(await screen.findByRole("button", { name: "Pause" }))
    await waitFor(() =>
      expect(app.calls.some((c) => c.route === `POST /api/automation/${AUTOMATION}/pause`)).toBe(true),
    )

    await userEvent.click(screen.getByRole("button", { name: "Run now" }))
    await waitFor(() =>
      expect(app.calls.some((c) => c.route === `POST /api/automation/${AUTOMATION}/run-now`)).toBe(true),
    )

    await userEvent.click(screen.getByRole("button", { name: "Remove" }))
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }))
    await waitFor(() => expect(app.calls.some((c) => c.route === `DELETE /api/automation/${AUTOMATION}`)).toBe(true))
    await waitFor(() => expect(app.router.state.location.pathname).toBe("/automation"))
  })
})

describe("Attention links", () => {
  it("links a request to its asking agent and its issue", async () => {
    const answers = recorded()

    answers.set("GET /api/attention", { data: [{ ...ask, issueId: issues[1]!.issueId }], cursor: {} })

    const app = open("/attention", answers)

    await waitForConnection(app)
    app.push(connected(1))

    expect((await screen.findByRole("link", { name: "From Spec writer" })).getAttribute("href")).toBe(
      `/p/${PROJECT}/agents/${ASKER}`,
    )
    expect(screen.getByRole("link", { name: "Open the issue" }).getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${issues[1]!.issueId}`,
    )
  })

  it("opens a review item on the Overview as its issue", async () => {
    const app = open(`/p/${PROJECT}`)

    await waitForConnection(app)
    app.push(connected(1))

    expect((await screen.findByRole("link", { name: /I-2 Web UI spec/ })).getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${issues[1]!.issueId}`,
    )
  })
})

const PEER_RUNNER = "ses_000000000009TestTestTestTe"

const onTwoMachines = () => {
  const answers = withPeer()
  const peerRunner = { ...sessions[2]!, sessionId: PEER_RUNNER, environmentId: PEER, title: "Peer runner" }

  answers.set(`GET /api/session@${PEER}`, { data: [peerRunner], cursor: {}, environments: [] })
  answers.set(`GET /api/session/status@${PEER}`, {
    [PEER_RUNNER]: { environmentId: PEER, sessionId: PEER_RUNNER, status: "working", git: null },
  })
  answers.set(`GET /api/attention@${PEER}`, {
    data: [{ ...ask, attentionId: "att_000000000009TestTestTestTe", sessionId: PEER_RUNNER, summary: "Peer ask?" }],
    cursor: {},
  })
  answers.set(`GET /api/issue@${PEER}`, { data: [], cursor: {} })
  answers.set("GET /api/issue", {
    data: [
      { ...issues[0]!, sessions: [...issues[0]!.sessions, { environmentId: PEER, sessionId: PEER_RUNNER }] },
      issues[1],
    ],
    cursor: {},
  })

  return answers
}

describe("Review fixes", () => {
  it("keeps the agent page working after Stop removes the agent from the live list", async () => {
    const answers = recorded()
    const runner = sessions.find((s) => s.sessionId === RUNNER)!

    answers.set(`GET /api/session/${RUNNER}`, {
      session: runner,
      reply: { executionId: 1, outcome: "completed", text: "Rebased", failure: null, endedAt: 15 },
    })
    replied(answers, RUNNER, "Rebased")
    answers.set(`POST /api/session/${RUNNER}/stop`, { sessionId: RUNNER })

    const app = open(`/p/${PROJECT}/agents/${RUNNER}`, answers)

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("Rebased")
    answers.set(`GET /api/session/${RUNNER}`, {
      session: { ...runner, state: "stopped" },
      reply: { executionId: 1, outcome: "completed", text: "Rebased", failure: null, endedAt: 15 },
    })
    await userEvent.click(screen.getByRole("button", { name: "Stop" }))
    await waitFor(() => expect(app.calls.some((c) => c.route === `POST /api/session/${RUNNER}/stop`)).toBe(true))
    app.push(sessionUpdated(2, { ...runner, state: "stopped" }))

    expect(await screen.findByText("Stopped")).toBeDefined()
    expect(screen.queryByText("Not found")).toBeNull()
    expect(screen.getByRole("textbox", { name: "Message" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Archive" })).toBeDefined()
  })

  it("lists a stopped agent of the issue from issue.get", async () => {
    const answers = recorded()
    const review = issues[1]!
    const old = { ...sessions[3]!, sessionId: "ses_000000000008TestTestTestTe", title: "Old worker", state: "stopped" }

    answers.set(`GET /api/issue/${review.issueId}`, { issue: review, sessions: [old] })

    const app = open(`/p/${PROJECT}/issues/${review.issueId}`, answers)

    await waitForConnection(app)
    app.push(connected(1))

    expect(await screen.findByRole("link", { name: "Old worker" })).toBeDefined()
    expect(screen.getByRole("link", { name: "Finisher" })).toBeDefined()
  })

  it("links an issue chip to the issue's machine and the agent to its own", async () => {
    const app = open(`/p/${PROJECT}/agents`, onTwoMachines())

    await waitForConnection(app)
    app.push(connected(1))
    app.push(connected(2, PEER))

    const title = await screen.findByRole("link", { name: "Peer runner" })
    const tile = title.closest("[data-slot=tile]") as HTMLElement

    expect(title.getAttribute("href")).toBe(`/p/${PROJECT}/agents/${PEER_RUNNER}?env=${PEER}`)
    expect(within(tile).getByRole("link", { name: "In progress I-1" }).getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${issues[0]!.issueId}`,
    )

    await userEvent.click(title)

    const header = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-slot=chat-view] header")

      expect(found?.textContent).toContain("Peer runner")

      return found!
    })

    expect(within(header).getByRole("link", { name: "In progress I-1" }).getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${issues[0]!.issueId}`,
    )
  })

  it("opens an issue of a second clone of the same repository on that clone's own project", async () => {
    const CLONE = "prj_000000000002TestTestTestTe"
    const answers = recorded()
    const fromClone = { ...issue(8, "From the clone", "todo", RUNNER), projectId: CLONE }

    answers.set("GET /api/project", {
      data: [project, { ...project, projectId: CLONE, directory: "/work/vibest-2" }],
      cursor: {},
    })
    answers.set(`GET /api/issue#${CLONE}`, { data: [fromClone], cursor: {} })
    answers.set(`GET /api/attention#${CLONE}`, { data: [], cursor: {} })

    const app = open(`/p/${PROJECT}/issues`, answers)

    await waitForConnection(app)
    app.push(connected(1))

    const row = await screen.findByRole("link", { name: /From the clone/ })

    expect(row.getAttribute("href")).toBe(`/p/${CLONE}/issues/${fromClone.issueId}`)
    expect(screen.getByRole("link", { name: /Live state/ }).getAttribute("href")).toBe(
      `/p/${PROJECT}/issues/${issues[0]!.issueId}`,
    )
  })

  it("shows every machine's requests and agents on the Overview, labelled with the machine", async () => {
    const app = open(`/p/${PROJECT}`, onTwoMachines())

    await waitForConnection(app)
    app.push(connected(1))
    app.push(connected(2, PEER))

    await screen.findByText("Approve the web UI spec?")
    await waitFor(() => expect(app.calls.some((c) => c.route === "GET /api/session" && onPeer(c))).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const peerAsk = await screen.findByText("Peer ask?")

    expect(within(peerAsk.closest("[role=alert]") as HTMLElement).getByText("m1")).toBeDefined()
    expect(
      within(screen.getByText("Approve the web UI spec?").closest("[role=alert]") as HTMLElement).queryByText("m1"),
    ).toBeNull()
    expect(screen.getByText("3 waiting for you")).toBeDefined()
    expect(screen.getByText(/^1 working$/)).toBeDefined()
  })

  it("keeps the Automation title and sidebar selection on the list and its detail", async () => {
    for (const path of ["/automation", `/automation/${AUTOMATION}`]) {
      const app = open(path)

      await waitForConnection(app)
      app.push(connected(1))
      await screen.findByText("PR gate")
      expect(within(screen.getByRole("banner")).getByText("Automation")).toBeDefined()
      expect(screen.getByRole("link", { name: "Automation" }).getAttribute("data-active")).toBe("true")
      await app.done()
      cleanup()
    }
  })

  it("does not offer Run now on a done automation", async () => {
    const answers = recorded()

    answers.set("GET /api/automation", { data: [{ ...automation, status: "done" }], cursor: {} })

    const app = open(`/automation/${AUTOMATION}`, answers)

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("PR gate")
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull()
  })
})

describe("Archived agents", () => {
  const archivedReply = { executionId: 1, outcome: "completed", text: "Done here", failure: null, endedAt: 15 }

  it("shows an archived agent read-only, by its real state", async () => {
    const answers = recorded()

    const gone = {
      ...sessions[3]!,
      sessionId: "ses_000000000007TestTestTestTe",
      title: "Old helper",
      state: "archived",
    }

    answers.set(`GET /api/session/${gone.sessionId}`, { session: gone, reply: archivedReply })
    replied(answers, gone.sessionId, "Done here")

    const app = open(`/p/${PROJECT}/agents/${gone.sessionId}`, answers)

    await waitForConnection(app)
    app.push(connected(1))

    expect(await screen.findByText("Archived")).toBeDefined()
    expect(screen.getByText("Done here")).toBeDefined()
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull()
  })

  it("labels archived agents on the issue detail", async () => {
    const answers = recorded()
    const review = issues[1]!

    const gone = {
      ...sessions[3]!,
      sessionId: "ses_000000000007TestTestTestTe",
      title: "Old helper",
      state: "archived",
    }

    answers.set(`GET /api/issue/${review.issueId}`, { issue: review, sessions: [gone] })

    const app = open(`/p/${PROJECT}/issues/${review.issueId}`, answers)

    await waitForConnection(app)
    app.push(connected(1))

    const tile = (await screen.findByRole("link", { name: "Old helper" })).closest("[data-slot=tile]") as HTMLElement

    expect(within(tile).getByText("Archived")).toBeDefined()
  })

  it("reloads the agent after Archive, so Back shows it archived", async () => {
    const answers = recorded()
    const runner = sessions.find((s) => s.sessionId === RUNNER)!

    answers.set(`GET /api/session/${RUNNER}`, { session: runner, reply: archivedReply })
    replied(answers, RUNNER, "Done here")
    answers.set(`POST /api/session/${RUNNER}/archive`, {
      sessionId: RUNNER,
      processes: "exited",
      pane: "closed",
      workspace: "none",
      worktree: "removed",
      path: "/work/vibest",
      branches: [],
      reasons: [],
    })

    const app = open(`/p/${PROJECT}/agents/${RUNNER}`, answers)

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByText("Done here")
    answers.set(`GET /api/session/${RUNNER}`, { session: { ...runner, state: "archived" }, reply: archivedReply })
    await userEvent.click(screen.getByRole("button", { name: "Archive" }))
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Archive" }))
    await waitFor(() => expect(app.router.state.location.pathname).toBe(`/p/${PROJECT}/agents`))
    app.push(sessionUpdated(2, { ...runner, state: "archived" }))

    app.router.history.back()

    expect(await screen.findByText("Archived")).toBeDefined()
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull()
  })
})

describe("Issue after its agent is archived", () => {
  it("shows the agent as Archived when the issue opens again", async () => {
    const answers = recorded()
    const runner = sessions.find((s) => s.sessionId === RUNNER)!
    const issue = issues[0]!

    answers.set(`GET /api/issue/${issue.issueId}`, { issue, sessions: [runner] })
    answers.set(`GET /api/session/${RUNNER}`, { session: runner, reply: null })
    answers.set(`POST /api/session/${RUNNER}/archive`, {
      sessionId: RUNNER,
      processes: "exited",
      pane: "closed",
      workspace: "none",
      worktree: "removed",
      path: "/work/vibest",
      branches: [],
      reasons: [],
    })

    const app = open(`/p/${PROJECT}/issues/${issue.issueId}`, answers)

    await waitForConnection(app)
    app.push(connected(1))
    await userEvent.click(await screen.findByRole("link", { name: runner.title }))
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }))
    answers.set(`GET /api/issue/${issue.issueId}`, { issue, sessions: [{ ...runner, state: "archived" }] })
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Archive" }))
    await waitFor(() => expect(app.router.state.location.pathname).toBe(`/p/${PROJECT}/agents`))
    app.push(sessionUpdated(2, { ...runner, state: "archived" }))
    void app.router.navigate({ to: `/p/${PROJECT}/issues/${issue.issueId}` })

    await waitFor(() => {
      const tile = screen.getByRole("link", { name: runner.title }).closest("[data-slot=tile]") as HTMLElement

      expect(within(tile).getByText("Archived")).toBeDefined()
    })
  })
})

describe("Installed on a phone", () => {
  const asInstalledPhone = (installed: boolean) =>
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        Object.assign(new EventTarget(), {
          matches: query.includes("max-width") || (installed && query.includes("display-mode: standalone")),
          media: query,
        }) as MediaQueryList,
    )

  it("shows a bottom tab bar with Projects, Attention and its count, and Automation", async () => {
    const media = asInstalledPhone(true)
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))

    const tabs = await screen.findByRole("navigation", { name: "Sections" })

    expect(within(tabs).getByRole("link", { name: "Projects" }).getAttribute("aria-current")).toBe("page")
    await waitFor(() => expect(within(tabs).getByRole("link", { name: "Attention (1)" })).toBeDefined())
    await userEvent.click(within(tabs).getByRole("link", { name: "Automation" }))
    await waitFor(() => expect(app.router.state.location.pathname).toBe("/automation"))
    expect(within(tabs).getByRole("link", { name: "Automation" }).getAttribute("aria-current")).toBe("page")
    expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toBeDefined()
    media.mockRestore()
  })

  it("has no tab bar in a phone browser tab or on the desktop", async () => {
    const media = asInstalledPhone(false)
    const app = open("/")

    await waitForConnection(app)
    app.push(connected(1))
    await screen.findByRole("button", { name: "Toggle Sidebar" })
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull()
    media.mockRestore()
  })
})
