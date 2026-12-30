import { act, cleanup, screen, waitFor } from "@testing-library/react"
import { DEMO, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { demoAsks } from "@vibest/app-api/demo-data"
import { afterEach, describe, expect, it } from "vitest"

import { AgentScreen } from "../src/screens/agent.tsx"
import { AttentionScreen } from "../src/screens/attention.tsx"
import { ComputerScreen } from "../src/screens/computer.tsx"
import { HomeScreen } from "../src/screens/home.tsx"
import { mount } from "./harness.tsx"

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
})
