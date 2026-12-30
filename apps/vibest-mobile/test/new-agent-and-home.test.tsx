import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { LaunchRequest } from "@vibest/app-api/api"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { SafeAreaInsetsContext } from "react-native-safe-area-context"
import { afterEach, describe, expect, it } from "vitest"

import { HomeScreen } from "../src/screens/home.tsx"
import { NewAgentScreen } from "../src/screens/new-agent.tsx"
import { button, closeMounted, open } from "./harness.tsx"

afterEach(closeMounted)

describe("new agent role default and Android FAB clearance", () => {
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

  it("leaves enough bottom room on the Android agent list to scroll the last row clear of the New agent button", async () => {
    const app = open()

    app.show(
      <SafeAreaInsetsContext value={{ top: 0, right: 0, bottom: 24, left: 0 }}>
        <HomeScreen />
      </SafeAreaInsetsContext>,
    )

    const row = await screen.findByTestId("agent-Spec writer")
    const fab = screen.getByTestId("fab")
    const fabWrapper = fab.parentElement!
    const fabBottom = Number.parseFloat(fabWrapper.style.bottom || getComputedStyle(fabWrapper).bottom)

    let current: HTMLElement | null = row
    let contentPadding = 0

    while (current !== null) {
      const bottom = Number.parseFloat(current.style.paddingBottom || getComputedStyle(current).paddingBottom)

      if (bottom > contentPadding) contentPadding = bottom
      current = current.parentElement
    }

    expect(fabBottom).toBe(40)
    expect(contentPadding).toBeGreaterThanOrEqual(fabBottom + 56 + 32)
  })
})
