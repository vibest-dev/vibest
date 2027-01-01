import { act, cleanup, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEMO, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { demoAsks, VIBEST, VIBEST_ON_SERVER, WEBSITE } from "@vibest/app-api/demo-data"
import { demoSession } from "@vibest/app-api/demo-story"
import { Session } from "@vibest/schema/session"
import { Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"

import { AgentScreen } from "../src/screens/agent.tsx"
import { AttentionScreen } from "../src/screens/attention.tsx"
import { ComputerScreen } from "../src/screens/computer.tsx"
import { HomeScreen } from "../src/screens/home.tsx"
import { ProjectScreen } from "../src/screens/project.tsx"
import { ProjectsScreen } from "../src/screens/projects.tsx"
import { button, inOrder, mount } from "./harness.tsx"

const decodeSession = Schema.decodeUnknownSync(Session.Info)

const mounted: Array<ReturnType<typeof mount>> = []

afterEach(async () => {
  cleanup()

  for (const app of mounted.splice(0)) {
    expect(app.failures).toEqual([])
    await app.done()
  }
})

describe("stopped and restarting agents", () => {
  it("keeps the asking agent's name on an open question when that agent is stopped or starting again", async () => {
    const [base] = demoAsks(Date.now())

    const ask = {
      ...base!,
      attentionId: "att_stopped_flags",
      environmentId: DEMO_MACHINE,
      projectId: DEMO.vibest,
      sessionId: DEMO.flags,
      summary: "Keep the old flag names as aliases?",
    }

    const app = mount({
      attention: async (environmentId) => (environmentId === DEMO_MACHINE ? [ask] : []),
    })

    mounted.push(app)
    app.show(<HomeScreen />)
    await screen.findByText("Keep the old flag names as aliases?")
    expect(await screen.findByText("Rename the flags")).toBeTruthy()
    cleanup()

    app.show(<AttentionScreen />)
    await screen.findByText("Keep the old flag names as aliases?")
    expect(await screen.findByText("Rename the flags")).toBeTruthy()
  })

  it("does not say there are no agents on a computer whose stopped agents have open questions", async () => {
    const app = mount(undefined, DEMO_SERVER)

    mounted.push(app)
    app.show(<ComputerScreen environmentId={DEMO_SERVER} />)
    await screen.findByText("Build server")

    act(() => {
      for (const { sessionId, projectId } of [
        { sessionId: DEMO.bench, projectId: DEMO.vibestOnServer },
        { sessionId: DEMO.flaky, projectId: DEMO.vibestOnServer },
        { sessionId: DEMO.backups, projectId: DEMO.infra },
      ])
        app.push(DEMO_SERVER, { type: "session.removed", data: { sessionId, projectId } })
    })

    await waitFor(() => expect(app.fleet.getSnapshot().sessions).toEqual([]))
    expect(screen.queryByText("No agents here yet. Open a project to start one.")).toBeNull()
  })

  it("keeps the model line as a plain label while stopped or restarting, and makes it selectable again once the agent reports its model", async () => {
    let restarted = false
    let readRestarted = false

    const app = mount({
      session: async (sessionId, environmentId) => {
        const detail = await app.api.session(sessionId, environmentId)

        if (!restarted) return detail
        readRestarted = true

        return {
          ...detail,
          session: { ...detail.session, state: "open", terminal: null, provider: null, model: null, variant: null },
        }
      },
    })

    mounted.push(app)
    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.markdown} />)
    await screen.findByRole("button", { name: "GLM 5.4 · high" })

    const live = app.fleet
      .getSnapshot()
      .sessions.find(({ session }) => session.sessionId === DEMO.chats.markdown)?.session

    restarted = true

    act(() => {
      if (live !== undefined)
        app.push(DEMO_MACHINE, {
          type: "session.updated",
          data: { session: { ...live, state: "stopped", terminal: null, provider: null, model: null, variant: null } },
        })
      app.push(DEMO_MACHINE, { type: "server.connected", data: { stream: "demo" } })
    })

    await waitFor(() => expect(readRestarted).toBe(true))
    expect(screen.getByText("GLM 5.4 · high")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "GLM 5.4 · high" })).toBeNull()
    expect(screen.queryByTestId("settings")).toBeNull()

    restarted = false

    act(() => {
      if (live !== undefined)
        app.push(DEMO_MACHINE, { type: "session.updated", data: { session: { ...live, state: "open" } } })
      app.push(DEMO_MACHINE, { type: "server.connected", data: { stream: "demo" } })
    })

    expect(await screen.findByRole("button", { name: "GLM 5.4 · high" })).toBeTruthy()
  })

  it("keeps a finished unread agent under Finished after it stops, asks each connected computer once, and removes it once looked at", async () => {
    const endedCalls: string[] = []
    let seen = false

    const app = mount({
      ended: async (environmentId) => {
        endedCalls.push(environmentId)

        const rows = await app.api.ended(environmentId)

        return rows.map((each) => (each.sessionId === DEMO.flags ? { ...each, needs: seen ? null : "look" } : each))
      },
      session: async (sessionId, environmentId) => {
        const detail = await app.api.session(sessionId, environmentId)

        return sessionId === DEMO.flags
          ? { ...detail, session: { ...detail.session, needs: seen ? null : "look" } }
          : detail
      },
      markSeen: async (request) => {
        await app.api.markSeen(request)

        if (request.sessionId === DEMO.flags) seen = true
      },
    })

    mounted.push(app)
    const home = app.show(<HomeScreen />)

    await screen.findByText("Rename the flags")
    await screen.findByText("Compare the payment providers")
    inOrder(["Working", "Finished", "Compare the payment providers", "Rename the flags", "Earlier"])

    await waitFor(() => expect([...endedCalls].sort()).toEqual([DEMO_MACHINE, DEMO_SERVER].sort()))

    act(() => {
      app.push(DEMO_MACHINE, {
        type: "session.status",
        data: { status: { environmentId: DEMO_MACHINE, sessionId: DEMO.release, status: "working", git: null } },
      })
      app.push(DEMO_SERVER, {
        type: "session.status",
        data: { status: { environmentId: DEMO_SERVER, sessionId: DEMO.bench, status: "working", git: null } },
      })
    })
    expect([...endedCalls].sort()).toEqual([DEMO_MACHINE, DEMO_SERVER].sort())

    const markdown = app.fleet
      .getSnapshot()
      .sessions.find(({ session }) => session.sessionId === DEMO.chats.markdown)?.session

    expect(markdown).toBeDefined()
    act(() => {
      app.push(DEMO_MACHINE, {
        type: "session.updated",
        data: { session: { ...markdown!, state: "stopped", terminal: null } },
      })
    })

    await waitFor(() =>
      expect(app.fleet.getSnapshot().sessions.some(({ session }) => session.sessionId === DEMO.chats.markdown)).toBe(
        false,
      ),
    )
    expect(screen.getByText("Compare the payment providers")).toBeTruthy()
    inOrder(["Working", "Finished", "Compare the payment providers", "Rename the flags", "Earlier"])
    expect([...endedCalls].sort()).toEqual([DEMO_MACHINE, DEMO_SERVER].sort())
    home.unmount()

    const agent = app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.flags} />)

    await waitFor(() => expect(seen).toBe(true), { timeout: 3000 })
    agent.unmount()

    app.show(<HomeScreen />)
    await screen.findByText("Compare the payment providers")
    await waitFor(() => expect(screen.queryByText("Rename the flags")).toBeNull())
  })

  it("shows the first five finished agents, and the rest after Show more", async () => {
    const now = Date.now()

    const stopped = Array.from({ length: 7 }, (_, i) =>
      decodeSession(
        demoSession(`ses_00000000009${i}FixtureFixture`, VIBEST_ON_SERVER, `Seed counter ${i + 1}`, {
          state: "stopped",
          needs: "look",
          activeAt: now - (i + 1) * 60_000,
          execution: { executionId: 1, outcome: "completed", summary: "Counted.", endedAt: now - (i + 1) * 60_000 },
        }),
      ),
    )

    const app = mount(
      {
        attention: async () => [],
        ended: async (environmentId) => (environmentId === DEMO_SERVER ? stopped : []),
      },
      DEMO_SERVER,
    )

    mounted.push(app)
    app.show(<HomeScreen />)
    await screen.findByText("Seed counter 5")
    expect(screen.queryByText("Seed counter 6")).toBeNull()

    await userEvent.setup().click(await button("Show 2 more"))
    expect(screen.getByText("Seed counter 7")).toBeTruthy()
  })

  it("shows a sole stopped unread finished agent instead of No agents yet, and shows No agents yet once looked at", async () => {
    const now = Date.now()

    const stopped = decodeSession(
      demoSession("ses_000000000097FixtureFixture", VIBEST_ON_SERVER, "Seed counter", {
        state: "stopped",
        needs: "look",
        activeAt: now - 60_000,
        execution: {
          executionId: 1,
          outcome: "completed",
          summary: "Counted 140 packets of broad beans.",
          endedAt: now - 60_000,
        },
      }),
    )

    const app = mount(
      {
        attention: async () => [],
        ended: async (environmentId) => (environmentId === DEMO_SERVER ? [stopped] : []),
      },
      DEMO_SERVER,
    )

    mounted.push(app)
    app.show(<HomeScreen />)
    await screen.findByText("Seed counter")

    act(() => {
      for (const { sessionId, projectId } of [
        { sessionId: DEMO.bench, projectId: DEMO.vibestOnServer },
        { sessionId: DEMO.flaky, projectId: DEMO.vibestOnServer },
        { sessionId: DEMO.backups, projectId: DEMO.infra },
      ])
        app.push(DEMO_SERVER, { type: "session.removed", data: { sessionId, projectId } })
    })

    await waitFor(() => expect(app.fleet.getSnapshot().sessions).toEqual([]))
    expect(screen.getByText("Finished")).toBeTruthy()
    expect(screen.getByText("Seed counter")).toBeTruthy()
    expect(screen.queryByText("No agents yet")).toBeNull()

    act(() => {
      app.push(DEMO_SERVER, {
        type: "session.updated",
        data: { session: { ...stopped, needs: null } },
      })
    })

    expect(await screen.findByText("No agents yet")).toBeTruthy()
    expect(screen.queryByText("Seed counter")).toBeNull()
  })

  it("leaves stopped failed, archived, and open-parent helper agents out of Finished", async () => {
    const now = Date.now()

    const extra = [
      demoSession("ses_000000000096FixtureFixture", VIBEST, "Seed counter", {
        state: "stopped",
        needs: "look",
        activeAt: now - 60_000,
        execution: { executionId: 1, outcome: "completed", summary: "Counted seeds.", endedAt: now - 60_000 },
      }),
      demoSession("ses_000000000095FixtureFixture", VIBEST, "Broken build", {
        state: "stopped",
        needs: "look",
        activeAt: now - 60_000,
        execution: { executionId: 1, outcome: "failed", summary: "Build failed.", endedAt: now - 60_000 },
      }),
      demoSession("ses_000000000094FixtureFixture", VIBEST, "Old report", {
        state: "archived",
        needs: "look",
        activeAt: now - 60_000,
        execution: { executionId: 1, outcome: "completed", summary: "Done.", endedAt: now - 60_000 },
      }),
      demoSession("ses_000000000093FixtureFixture", VIBEST, "Child check", {
        parentSessionId: DEMO.release,
        state: "stopped",
        needs: "look",
        activeAt: now - 60_000,
        execution: { executionId: 1, outcome: "completed", summary: "Checked child.", endedAt: now - 60_000 },
      }),
    ].map((each) => decodeSession(each))

    const app = mount({
      ended: async (environmentId) => {
        const rows = await app.api.ended(environmentId)

        return environmentId === DEMO_MACHINE ? [...rows, ...extra] : rows
      },
    })

    mounted.push(app)
    app.show(<HomeScreen />)
    await screen.findByText("Seed counter")
    expect(screen.queryByText("Broken build")).toBeNull()
    expect(screen.queryByText("Old report")).toBeNull()
    expect(screen.queryByText("Child check")).toBeNull()
    expect(screen.queryByText("Rename the flags")).toBeNull()
  })

  it("treats a stopped unread finished agent as active in Projects and on its project page until looked at", async () => {
    const now = Date.now()
    const endedCalls: string[] = []
    let seen = false

    const seed = decodeSession(
      demoSession("ses_000000000092FixtureFixture", WEBSITE, "Seed counter", {
        harness: "pi",
        state: "stopped",
        needs: "look",
        activeAt: now - 15 * 60_000,
        execution: {
          executionId: 1,
          outcome: "completed",
          summary: "Counted 140 packets.",
          endedAt: now - 15 * 60_000,
        },
      }),
    )

    const older = decodeSession(
      demoSession("ses_000000000091FixtureFixture", WEBSITE, "Old check", {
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

    const app = mount({
      ended: async (environmentId) => {
        endedCalls.push(environmentId)

        const rows = await app.api.ended(environmentId)

        return environmentId === DEMO_MACHINE ? [...rows, { ...seed, needs: seen ? null : "look" }, older] : rows
      },
    })

    mounted.push(app)
    const list = app.show(<ProjectsScreen />)
    const row = await button("website")

    await waitFor(() => {
      expect(row.textContent).toContain("2 agents")
      expect(row.textContent).toContain("1 finished")
    })
    await waitFor(() => expect([...endedCalls].sort()).toEqual([DEMO_MACHINE, DEMO_SERVER].sort()))
    list.unmount()

    const project = app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.website} />)

    await screen.findByText("Seed counter")
    await screen.findByText("Old check")
    inOrder(["Seed counter", "Docs", "Earlier", "Old check"])
    expect([...endedCalls].sort()).toEqual([DEMO_MACHINE, DEMO_SERVER].sort())

    act(() => {
      app.push(DEMO_MACHINE, { type: "session.removed", data: { sessionId: DEMO.docs, projectId: DEMO.website } })
    })
    await waitFor(() => expect(screen.queryByText("Docs")).toBeNull())
    inOrder(["Seed counter", "Earlier", "Old check"])

    seen = true
    act(() => {
      app.push(DEMO_MACHINE, { type: "session.updated", data: { session: { ...seed, needs: null } } })
    })
    await waitFor(() => inOrder(["Earlier", "Seed counter", "Old check"]))
    project.unmount()

    app.show(<ProjectsScreen />)
    const after = await button("website")

    expect(after.textContent).toContain("0 agents")
    expect(after.textContent).not.toContain("finished")
  })

  it("shows a stopped agent that waits for an answer under Needs you alone", async () => {
    const app = mount()
    mounted.push(app)

    app.show(<ProjectScreen environmentId={DEMO_MACHINE} projectId={DEMO.vibest} />)
    await screen.findByTestId("agent-Rename the flags")

    const [demoAsk] = demoAsks(Date.now())
    const attention = { ...demoAsk!, sessionId: DEMO.flags, issueId: null, summary: "Which flags?" }

    act(() => app.push(DEMO_MACHINE, { type: "attention.updated", data: { attention } }))
    await screen.findByText("Which flags?")
    inOrder(["Needs you", "Which flags?"])
    expect(screen.queryByTestId("agent-Rename the flags")).toBeNull()

    act(() =>
      app.push(DEMO_MACHINE, {
        type: "attention.updated",
        data: { attention: { ...attention, resolvedAt: Date.now() } },
      }),
    )
    await screen.findByTestId("agent-Rename the flags")
    inOrder(["Earlier", "Rename the flags"])
  })
})
