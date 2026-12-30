import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { LaunchRequest } from "@vibest/app-api/api"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { afterEach, describe, expect, it } from "vitest"

import { NewAgentScreen } from "../src/screens/new-agent.tsx"
import { button, closeMounted, open } from "./harness.tsx"

afterEach(closeMounted)

describe("new agent role default", () => {
  it("starts a new agent with the first listed role (coordinator) instead of hardcoding general", async () => {
    const launches: LaunchRequest[] = []

    const app = open({
      roles: async () => [
        { agentId: "coordinator", description: "plans and directs the work", plugin: "vibest" },
        { agentId: "general", description: "does the work itself", plugin: "vibest" },
      ],
      launch: async (request) => {
        launches.push(request)

        return DEMO.bench
      },
    })

    const user = userEvent.setup()

    app.show(<NewAgentScreen given={{ environmentId: DEMO_MACHINE, projectId: DEMO.website }} />)
    await screen.findByText("coordinator")
    expect(screen.getByTestId("role").textContent).toContain("coordinator")
    await user.type(await screen.findByLabelText("Task"), "Coordinate the release")
    await user.click(await button("Start agent"))

    await waitFor(() => expect(launches).toHaveLength(1))
    expect(launches[0]?.agent).toBe("coordinator")
  })
})
