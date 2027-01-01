import { act, cleanup, screen, waitFor, within } from "@testing-library/react"
import { TRANSCRIPTS } from "@vibest/app-api/context"
import { DEMO, DEMO_LAPTOP, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { demoAsks, NOTES, WEBSITE } from "@vibest/app-api/demo-data"
import { demoSession } from "@vibest/app-api/demo-story"
import { endedKey } from "@vibest/app-api/queries"
import { Session } from "@vibest/schema/session"
import { Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"

import { ListPane } from "../src/list-pane.tsx"
import { AgentScreen } from "../src/screens/agent.tsx"
import { AttentionScreen } from "../src/screens/attention.tsx"
import { HomeScreen } from "../src/screens/home.tsx"
import { ProjectScreen } from "../src/screens/project.tsx"
import { ProjectsScreen } from "../src/screens/projects.tsx"
import { WideProvider } from "../src/wide.ts"
import { button, closeMounted, inOrder, open } from "./harness.tsx"
import { frame } from "./native.tsx"

const decodeSession = Schema.decodeUnknownSync(Session.Info)

const PHONE = { width: 390, height: 844 }

const TABLET = { width: 1280, height: 800 }

const goAway = (app: ReturnType<typeof open>, environmentId: string) => {
  const member = app.fleet.members.find((each) => each.computer.id === environmentId)!

  member.live.pause()
  member.live.problem = { type: "offline", message: `${member.computer.name} does not answer.` }
  member.live.set({ ...member.live.getSnapshot(), note: "Reconnecting…" })
}

const reconnect = (app: ReturnType<typeof open>, environmentId: string) => {
  const member = app.fleet.members.find((each) => each.computer.id === environmentId)!

  member.live.problem = null
  member.live.set({ ...member.live.getSnapshot(), note: "" })
  member.live.resume()
}

afterEach(async () => {
  Object.assign(frame, PHONE)
  await closeMounted()
})

describe("without a connection", () => {
  it("keeps away questions, unread agents, Attention count, and project counts and order", async () => {
    const now = Date.now()
    const [base] = demoAsks(now)

    const docsAsk = {
      ...base!,
      attentionId: "att_docs_copy",
      environmentId: DEMO_MACHINE,
      projectId: DEMO.website,
      sessionId: DEMO.docs,
      summary: "Approve the new homepage copy?",
      updatedAt: now - 10_000,
    }

    const looseAsk = {
      ...base!,
      attentionId: "att_website_domain",
      environmentId: DEMO_MACHINE,
      projectId: DEMO.website,
      sessionId: null,
      summary: "Check domain renewal before Friday",
      updatedAt: now - 20_000,
    }

    const serverAsk = {
      ...base!,
      attentionId: "att_server_backups",
      environmentId: DEMO_SERVER,
      projectId: DEMO.infra,
      sessionId: DEMO.backups,
      summary: "Where should the nightly backups go?",
      updatedAt: now - 30_000,
    }

    const seed = decodeSession(
      demoSession("ses_000000000081FixtureFixture", WEBSITE, "Seed counter", {
        harness: "pi",
        state: "stopped",
        needs: "look",
        activeAt: now - 5 * 60_000,
        execution: {
          executionId: 1,
          outcome: "completed",
          summary: "Counted 140 packets.",
          endedAt: now - 5 * 60_000,
        },
      }),
    )

    const oldStopped = decodeSession(
      demoSession("ses_000000000082FixtureFixture", WEBSITE, "Old check", {
        harness: "pi",
        state: "stopped",
        activeAt: now - 5 * 60 * 60_000,
        execution: {
          executionId: 1,
          outcome: "completed",
          summary: "Checked shelves.",
          endedAt: now - 5 * 60 * 60_000,
        },
      }),
    )

    const app = open({
      attention: async (environmentId) => {
        if (environmentId === DEMO_MACHINE) return [docsAsk, looseAsk]

        if (environmentId === DEMO_SERVER) return [serverAsk]

        return []
      },
      ended: async (environmentId) => {
        const rows = await app.api.ended(environmentId)

        return environmentId === DEMO_MACHINE ? [...rows, seed, oldStopped] : rows
      },
    })

    const pillColor = (rowId: string, label: string) =>
      getComputedStyle(within(screen.getByTestId(rowId)).getByText(label)).color

    const readProjects = async () => {
      const view = app.show(<ProjectsScreen />)

      await waitFor(() => {
        const website = screen.getByTestId("project-website")

        expect(website.textContent).toContain("2 agents")
        expect(website.textContent).toContain("2 need you")
      })

      const rows = screen.getAllByTestId(/^project-/)

      const snapshot = {
        order: rows.map((row) => row.getAttribute("data-testid")),
        byId: Object.fromEntries(rows.map((row) => [row.getAttribute("data-testid")!, row.textContent ?? ""])),
        banner: screen.queryByText(/does not answer/)?.textContent ?? null,
        idleColor: getComputedStyle(within(screen.getByTestId("project-notes")).getByText(/MacBook Pro/)).color,
        websitePill: pillColor("project-website", "2 need you"),
        vibestPill: pillColor("project-vibest", "2 need you"),
        infraPill: pillColor("project-infra", "1 needs you"),
      }

      view.unmount()

      return snapshot
    }

    const attentionBadge = async () => {
      Object.assign(frame, TABLET)

      const view = app.show(
        <WideProvider>
          <ListPane />
        </WideProvider>,
      )

      const tab = await screen.findByRole("tab", { name: /^Attention, \d+$/ })
      const badge = within(tab).getByText(/^\d+$/).textContent

      view.unmount()
      Object.assign(frame, PHONE)

      return badge
    }

    const beforeProjects = await readProjects()
    const beforeBadge = await attentionBadge()

    expect(beforeProjects.banner).toBeNull()
    expect(beforeProjects.byId["project-website"]).toContain("2 agents · Mac mini")
    expect(beforeProjects.byId["project-website"]).not.toContain("(offline)")
    expect(beforeProjects.byId["project-vibest"]).toContain("Mac mini, Build server")
    expect(beforeProjects.byId["project-notes"]).toContain("MacBook Pro (offline)")
    expect(beforeProjects.websitePill).toBe(beforeProjects.vibestPill)
    expect(beforeProjects.infraPill).toBe(beforeProjects.vibestPill)

    act(() => goAway(app, DEMO_MACHINE))

    const home = app.show(<HomeScreen />)

    await screen.findByText("Needs you")
    const miniHeading = await screen.findByRole("heading", { name: "Mac mini" })

    await screen.findByText("Seed counter")
    expect(
      screen.getByText("Benchmarks").compareDocumentPosition(miniHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      miniHeading.compareDocumentPosition(screen.getByText("Approve the new homepage copy?")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    inOrder([
      "Needs you",
      "Where should the nightly backups go?",
      "Flaky test hunt",
      "Working",
      "Benchmarks",
      "Approve the new homepage copy?",
      "Check domain renewal before Friday",
      "Spec writer",
      "Seed counter",
      "Ship 1.4",
    ])
    expect(
      screen.getByText("Ship 1.4").compareDocumentPosition(screen.getByRole("heading", { name: "MacBook Pro" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getAllByText(/^Offline\. Last seen/)).toHaveLength(2)
    home.unmount()

    const attention = app.show(<AttentionScreen />)

    await screen.findByText("Where should the nightly backups go?")
    await screen.findByText("Approve the new homepage copy?")
    await screen.findByText("Check domain renewal before Friday")
    expect(screen.getAllByText("Approve the new homepage copy?")).toHaveLength(1)
    expect(screen.getAllByText("Check domain renewal before Friday")).toHaveLength(1)

    const attentionMini = screen.getByRole("heading", { name: "Mac mini" })

    expect(
      screen.getByText("Where should the nightly backups go?").compareDocumentPosition(attentionMini) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      attentionMini.compareDocumentPosition(screen.getByText("Approve the new homepage copy?")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    inOrder([
      "Where should the nightly backups go?",
      "Approve the new homepage copy?",
      "Check domain renewal before Friday",
      "Spec writer",
      /^Offline\. Last seen/,
    ])

    const attentionRows = screen.getAllByTestId(/^(ask-|agent-)/)

    expect(String(attentionRows.length)).toBe(beforeBadge)
    attention.unmount()

    expect(await attentionBadge()).toBe(beforeBadge)

    const afterProjects = await readProjects()

    expect(afterProjects.order).toEqual(beforeProjects.order)
    expect(afterProjects.banner).toBeNull()
    expect(afterProjects.byId["project-website"]).toContain("2 agents · Mac mini (offline)")
    expect(afterProjects.byId["project-website"]).toContain("2 need you")
    expect(afterProjects.byId["project-vibest"]).toContain("Mac mini (offline), Build server")
    expect(afterProjects.byId["project-vibest"]).toContain("2 need you")
    expect(afterProjects.byId["project-infra"]).toContain("Build server")
    expect(afterProjects.byId["project-infra"]).not.toContain("(offline)")
    expect(afterProjects.byId["project-notes"]).toContain("MacBook Pro (offline)")
    expect(afterProjects.websitePill).toBe(afterProjects.idleColor)
    expect(afterProjects.websitePill).not.toBe(beforeProjects.websitePill)
    expect(afterProjects.vibestPill).toBe(beforeProjects.vibestPill)
    expect(afterProjects.infraPill).toBe(beforeProjects.infraPill)

    const afterProject = app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.website} />)

    await screen.findByText("Mac mini does not answer.")
    await screen.findByText("Check domain renewal before Friday")
    await screen.findByText("Seed counter")
    await screen.findByText("Old check")
    inOrder(["Needs you", "Check domain renewal before Friday", "Docs", "Seed counter", "Earlier", "Old check"])
    expect((await button("New agent")).getAttribute("aria-disabled")).toBe("true")
    afterProject.unmount()

    act(() => goAway(app, DEMO_SERVER))

    const allAwayProjects = await readProjects()

    expect(allAwayProjects.order).toEqual(beforeProjects.order)
    expect(allAwayProjects.banner).toBe("Mac mini does not answer.")
    expect(allAwayProjects.byId["project-vibest"]).toContain("Mac mini (offline), Build server (offline)")
    expect(allAwayProjects.byId["project-infra"]).toContain("Build server (offline)")
    expect(allAwayProjects.vibestPill).toBe(allAwayProjects.idleColor)
    expect(allAwayProjects.infraPill).toBe(allAwayProjects.idleColor)
  })

  it("does not cut off waiting questions or unread finished agents in an away section", async () => {
    const now = Date.now()
    const [base] = demoAsks(now)

    const sixAsks = Array.from({ length: 6 }, (_, i) => ({
      ...base!,
      attentionId: `att_laptop_${i + 1}`,
      environmentId: DEMO_LAPTOP,
      projectId: DEMO.notes,
      sessionId: null,
      summary: `Laptop question ${i + 1}`,
      updatedAt: now - (i + 1) * 1000,
    }))

    const unreadStopped = decodeSession(
      demoSession("ses_000000000083FixtureFixture", NOTES, "Notes audit", {
        harness: "pi",
        state: "stopped",
        needs: "look",
        activeAt: now - 60_000,
        execution: { executionId: 1, outcome: "completed", summary: "Audited every folder.", endedAt: now - 60_000 },
      }),
    )

    const app = open({
      attention: async (environmentId) => (environmentId === DEMO_LAPTOP ? sixAsks : []),
    })

    app.queryClient.setQueryData(endedKey(DEMO_LAPTOP), [unreadStopped])
    app.show(<HomeScreen />)
    await screen.findByText("Laptop question 1")
    await screen.findByText("Laptop question 6")
    await screen.findByText("Notes audit")

    const laptopHeading = screen.getByRole("heading", { name: "MacBook Pro" })

    expect(
      laptopHeading.compareDocumentPosition(screen.getByText("Laptop question 1")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    inOrder(["Laptop question 1", "Laptop question 6", "Notes audit", "Sync conflicts", /^Offline\. Last seen/])
    cleanup()
  })

  it("marks an unread chat seen once the connection returns and the chat loads, and only once", async () => {
    let offline = false
    const seen: string[] = []

    const app = open(
      {
        session: async (sessionId, environmentId) => {
          if (offline) throw new Error("offline")

          return app.api.session(sessionId, environmentId)
        },
        messages: async (sessionId, environmentId, cursor) => {
          if (offline) throw new Error("offline")

          return app.api.messages(sessionId, environmentId, cursor)
        },
        inbox: async (request) => {
          if (offline) throw new Error("offline")

          return app.api.inbox(request)
        },
        markSeen: async (request) => {
          if (offline) throw new Error("offline")
          seen.push(request.sessionId)
          await app.api.markSeen(request)
        },
      },
      DEMO_SERVER,
    )

    await waitFor(() =>
      expect(app.fleet.getSnapshot().sessions.some(({ session }) => session.sessionId === DEMO.flaky)).toBe(true),
    )

    offline = true
    act(() => goAway(app, DEMO_SERVER))

    app.show(<AgentScreen environmentId={DEMO_SERVER} sessionId={DEMO.flaky} />)
    await screen.findByText("Couldn't load this chat")
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(seen).toEqual([])

    offline = false
    act(() => reconnect(app, DEMO_SERVER))

    await waitFor(() => expect(seen).toEqual([DEMO.flaky]), { timeout: 5000 })
    await waitFor(() =>
      expect(
        app.fleet.getSnapshot().sessions.find(({ session }) => session.sessionId === DEMO.flaky)?.session.needs,
      ).toBeNull(),
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(seen).toEqual([DEMO.flaky])
  })

  it("waits for reconnect before marking a cached unread chat seen", async () => {
    let offline = false
    const seen: string[] = []

    const app = open(
      {
        markSeen: async (request) => {
          if (offline) throw new Error("offline")
          seen.push(request.sessionId)
          await app.api.markSeen(request)
        },
      },
      DEMO_SERVER,
    )

    await waitFor(() =>
      expect(app.fleet.getSnapshot().sessions.some(({ session }) => session.sessionId === DEMO.flaky)).toBe(true),
    )

    app.queryClient.setQueryData([TRANSCRIPTS, DEMO_SERVER, DEMO.flaky], {
      messages: [],
      before: null,
      after: null,
      inbox: [],
      sent: [],
    })

    offline = true
    act(() => goAway(app, DEMO_SERVER))

    app.show(<AgentScreen environmentId={DEMO_SERVER} sessionId={DEMO.flaky} />)
    await screen.findByText("Nothing has been said yet.")
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(seen).toEqual([])

    offline = false
    act(() => reconnect(app, DEMO_SERVER))

    await waitFor(() => expect(seen).toEqual([DEMO.flaky]), { timeout: 5000 })
    expect(seen).toEqual([DEMO.flaky])
  })
})
