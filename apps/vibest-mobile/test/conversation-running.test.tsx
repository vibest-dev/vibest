import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import type { Transcript } from "@vibest/schema/transcript"
import { afterEach, describe, expect, it } from "vitest"

import { AgentScreen } from "../src/screens/agent.tsx"
import { button, closeMounted, open } from "./harness.tsx"

const SOON = { timeout: 5000 }

const tool = (
  id: string,
  kind: Transcript.ToolKind,
  title: string,
  state: "input-available" | "output-available",
  times: { readonly startedAt?: number; readonly endedAt?: number } = {},
): Transcript.Part => {
  const vibest = { ref: id, size: 1, title, kind, ...times }

  const base = {
    type: "dynamic-tool" as const,
    toolName: kind,
    toolCallId: id,
    input: null,
    callProviderMetadata: { vibest },
  }

  return state === "output-available" ? { ...base, state, output: null } : { ...base, state }
}

const thought: Transcript.Part = {
  type: "reasoning",
  text: "",
  providerMetadata: { vibest: { ref: "r1", size: 1 } },
}

const mixedTurn = (over: boolean): Transcript.MessagePage => {
  const meta = { harness: "claude", time: 1000, executionId: 1 }
  const startedAt = Date.now() - 14_000

  const steps: Transcript.Part[] = [
    tool(
      "s1",
      "command",
      "pnpm test",
      over ? "output-available" : "input-available",
      over ? { startedAt, endedAt: startedAt + 5000 } : { startedAt },
    ),
    tool("s2", "read", "a.rs", "output-available"),
    tool("s3", "read", "b.rs", "output-available"),
    thought,
    tool("s4", "edit", "a.rs", "output-available"),
  ]

  const user: Transcript.Message = { id: "u1", role: "user", metadata: meta, parts: [{ type: "text", text: "Fix it" }] }

  const assistant: Transcript.Message = {
    id: "a1",
    role: "assistant",
    metadata: meta,
    parts: over ? [...steps, { type: "text", text: "Fixed." }] : steps,
  }

  const idle: Transcript.Message = {
    id: "idle:1",
    role: "system",
    metadata: { harness: "claude", time: 21_000, executionId: 1 },
    parts: [
      {
        type: "data-vibest-idle",
        data: {
          outcome: "completed",
          allocatedAt: 1000,
          endedAt: 21_000,
          files: [],
          commands: { total: 1, failed: 0 },
        },
      },
    ],
  }

  return { data: over ? [idle, assistant, user] : [assistant, user], cursor: {} }
}

afterEach(closeMounted)

describe("a running turn in the phone conversation", () => {
  it("keeps a folded turn folded when it ends while scrolled up", async () => {
    const user = userEvent.setup()
    let over = false

    const app = open({
      messages: async () => mixedTurn(over),
      inbox: async () => [],
    })

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    await button("4 steps")
    await user.click(await button("Scroll to the start"))
    await button("Jump to the end")

    over = true
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })

    const worked = await screen.findByRole("button", { name: "20s · 4 steps" }, SOON)

    expect(worked.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("pnpm test")).toBeNull()
    expect(screen.queryByText("Thought")).toBeNull()
  })

  it("keeps an opened running group open when it ends while scrolled up and keeps the running step still", async () => {
    const user = userEvent.setup()
    let over = false

    const app = open({
      messages: async () => mixedTurn(over),
      inbox: async () => [],
    })

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    await user.click(await button("4 steps"))

    const runningStep = await screen.findByLabelText("pnpm test, running")

    expect(within(runningStep).queryByRole("progressbar")).toBeNull()
    expect(within(runningStep).queryByText(/^\d+s$/)).toBeNull()

    await user.click(await button("Scroll to the start"))
    await button("Jump to the end")

    over = true
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })

    const worked = await screen.findByRole("button", { name: "20s · 4 steps" }, SOON)

    expect(worked.getAttribute("aria-expanded")).toBe("true")
    const finishedStep = await screen.findByLabelText("pnpm test")

    expect(within(finishedStep).getByText("5s")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Read 2 files" }).getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByLabelText("Read a.rs")).toBeTruthy()
    expect(screen.getByLabelText("Read b.rs")).toBeTruthy()
    expect(screen.getByLabelText("Edited a.rs")).toBeTruthy()
  })

  it("keeps streamed words with a leading empty line once and in place when recorded", async () => {
    let recorded = false
    const meta = { harness: "claude", time: 1000, executionId: 1 }

    const app = open({
      messages: async () => ({
        data: recorded
          ? [
              {
                id: "a1",
                role: "assistant",
                metadata: meta,
                parts: [{ type: "text", text: "\nThe wait is in seconds." }],
              },
              { id: "u1", role: "user", metadata: meta, parts: [{ type: "text", text: "Why?" }] },
            ]
          : [{ id: "u1", role: "user", metadata: meta, parts: [{ type: "text", text: "Why?" }] }],
        cursor: {},
      }),
      inbox: async () => [],
    })

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)
    await screen.findByText("Why?")

    app.push(DEMO_MACHINE, {
      type: "session.text.delta",
      data: { sessionId: DEMO.chats.retry, ordinal: 0, delta: "\nThe wait" },
    })

    const writes = await screen.findByText("The wait", undefined, SOON)

    recorded = true
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })

    await waitFor(() => expect(screen.getAllByText(/The wait/)).toHaveLength(1), SOON)
    expect(writes.isConnected).toBe(true)
    expect(writes.textContent).toBe("The wait is in seconds.")
  })
})
