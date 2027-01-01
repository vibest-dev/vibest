import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { afterEach, describe, expect, it } from "vitest"

import { AgentScreen } from "../src/screens/agent.tsx"
import { button, closeMounted, open } from "./harness.tsx"

afterEach(closeMounted)

describe("a refused step in the phone conversation", () => {
  it("shows the user's words on the folded line and not run when opened", async () => {
    const user = userEvent.setup()

    const app = open({
      messages: async () => ({
        data: [
          {
            id: "idle:1",
            role: "system",
            metadata: { harness: "claude", executionId: 1, time: 2_000 },
            parts: [
              {
                type: "data-vibest-idle",
                data: {
                  outcome: "completed",
                  allocatedAt: 0,
                  endedAt: 2_000,
                  files: [],
                  commands: { total: 0, failed: 0 },
                },
              },
            ],
          },
          {
            id: "a1",
            role: "assistant",
            metadata: { harness: "claude", executionId: 1, time: 1_500 },
            parts: [
              {
                type: "dynamic-tool",
                toolName: "Bash",
                toolCallId: "t1",
                input: null,
                state: "output-denied",
                approval: { id: "t1", approved: false, reason: "Skip build folder for now." },
                callProviderMetadata: {
                  vibest: {
                    ref: "k:1",
                    size: 0,
                    title: "Make the build folder",
                    kind: "command",
                    startedAt: 500,
                    endedAt: 1_500,
                  },
                },
              },
              { type: "text", text: "Okay, I will skip the build folder for now." },
            ],
          },
          {
            id: "u1",
            role: "user",
            metadata: { harness: "claude", executionId: 1, time: 0 },
            parts: [{ type: "text", text: "Set up the build" }],
          },
        ],
        cursor: {},
      }),
      inbox: async () => [],
    })

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.failed} />)

    const folded = await button("2s · Skip build folder for now.")

    expect(screen.getByText("Okay, I will skip the build folder for now.")).toBeTruthy()
    expect(screen.queryByText(/command failed/)).toBeNull()

    await user.click(folded)
    expect(await screen.findByLabelText("Make the build folder, not run")).toBeTruthy()
    expect(screen.getByText("not run")).toBeTruthy()
    expect(screen.queryByText("failed")).toBeNull()
    expect(screen.queryByText("1s")).toBeNull()
  })
})
