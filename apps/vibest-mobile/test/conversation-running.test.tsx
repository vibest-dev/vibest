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

const twoRunsTurn = (over: boolean): Transcript.MessagePage => {
  const meta = { harness: "claude", time: 1000, executionId: 1 }
  const startedAt = Date.now() - 14_000

  const parts: Transcript.Part[] = [
    tool("s1", "command", "pnpm test", "output-available"),
    tool("s2", "edit", "a.rs", "output-available"),
    { type: "text", text: "Found it." },
    tool("s3", "read", "b.rs", "output-available"),
    tool(
      "s4",
      "command",
      "pnpm check",
      over ? "output-available" : "input-available",
      over ? { startedAt, endedAt: startedAt + 5000 } : { startedAt },
    ),
    { type: "text", text: "Fixed." },
  ]

  const user: Transcript.Message = {
    id: "u1",
    role: "user",
    metadata: meta,
    parts: [{ type: "text", text: "Fix it" }],
  }

  const assistant: Transcript.Message = {
    id: "a1",
    role: "assistant",
    metadata: meta,
    parts,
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
          files: [{ path: "a.rs", added: 2, removed: 1 }],
          commands: { total: 2, failed: 0 },
        },
      },
    ],
  }

  return { data: over ? [idle, assistant, user] : [assistant, user], cursor: {} }
}

const finish = (app: ReturnType<typeof open>) => {
  app.push(DEMO_MACHINE, {
    type: "session.status",
    data: { status: { environmentId: DEMO_MACHINE, sessionId: DEMO.chats.retry, status: "idle", git: null } },
  })
  app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })
}

afterEach(closeMounted)

describe("a running turn in the phone conversation", () => {
  it("keeps the running layout when a turn ends while scrolled up with nothing open, and finishes on reopen", async () => {
    const user = userEvent.setup()
    let over = false

    const app = open({
      messages: async () => twoRunsTurn(over),
      inbox: async () => [],
    })

    const shown = app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    expect(await screen.findAllByRole("button", { name: "2 steps" })).toHaveLength(2)
    expect(screen.getByText("Found it.")).toBeTruthy()
    expect(screen.getByText("Fixed.")).toBeTruthy()
    expect(screen.getByLabelText("Working, pnpm check")).toBeTruthy()

    await user.click(await button("Scroll to the start"))
    await button("Jump to the end")

    over = true
    finish(app)

    await screen.findByRole("button", { name: "20s · 1 file +2 −1" }, SOON)
    const groups = screen.getAllByRole("button", { name: "2 steps" })

    expect(groups).toHaveLength(2)
    expect(groups[0]!.getAttribute("aria-expanded")).toBe("false")
    expect(groups[1]!.getAttribute("aria-expanded")).toBe("false")
    expect(screen.getByText("Found it.")).toBeTruthy()
    expect(screen.getByText("Fixed.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "20s · 4 steps" })).toBeNull()
    expect(screen.queryByLabelText(/^Working/)).toBeNull()

    shown.unmount()
    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    const worked = await screen.findByRole("button", { name: "20s · 4 steps" }, SOON)

    expect(worked.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("Found it.")).toBeNull()
    expect(screen.getByText("Fixed.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "1 file +2 −1" })).toBeTruthy()
  })

  it("keeps the running layout at the foot when the second run is open and keeps the running step still", async () => {
    const user = userEvent.setup()
    let over = false

    const app = open({
      messages: async () => twoRunsTurn(over),
      inbox: async () => [],
    })

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    const runs = await screen.findAllByRole("button", { name: "2 steps" })

    await user.click(runs[1]!)

    const runningStep = await screen.findByLabelText("pnpm check, running")

    expect(within(runningStep).queryByRole("progressbar")).toBeNull()
    expect(within(runningStep).queryByText(/^\d+s$/)).toBeNull()

    over = true
    finish(app)

    await screen.findByRole("button", { name: "20s · 1 file +2 −1" }, SOON)
    const groups = screen.getAllByRole("button", { name: "2 steps" })

    expect(groups).toHaveLength(2)
    expect(groups[0]!.getAttribute("aria-expanded")).toBe("false")
    expect(groups[1]!.getAttribute("aria-expanded")).toBe("true")
    expect(screen.queryByLabelText("pnpm test")).toBeNull()
    expect(screen.getByText("Found it.")).toBeTruthy()
    expect(screen.getByLabelText("Read b.rs")).toBeTruthy()
    expect(within(screen.getByLabelText("pnpm check")).getByText("5s")).toBeTruthy()
    expect(screen.getByText("Fixed.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "20s · 4 steps" })).toBeNull()
    expect(screen.queryByLabelText(/^Working/)).toBeNull()
  })

  it("takes the finished layout at once when a turn ends at the foot with nothing open", async () => {
    let over = false

    const app = open({
      messages: async () => twoRunsTurn(over),
      inbox: async () => [],
    })

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)

    expect(await screen.findAllByRole("button", { name: "2 steps" })).toHaveLength(2)
    expect(screen.getByText("Found it.")).toBeTruthy()
    expect(screen.getByText("Fixed.")).toBeTruthy()

    over = true
    finish(app)

    const worked = await screen.findByRole("button", { name: "20s · 4 steps" }, SOON)

    expect(worked.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByRole("button", { name: "2 steps" })).toBeNull()
    expect(screen.queryByText("Found it.")).toBeNull()
    expect(screen.getByText("Fixed.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "1 file +2 −1" })).toBeTruthy()
    expect(screen.queryByLabelText(/^Working/)).toBeNull()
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

  it("does not duplicate streamed text or hide the running command title when a tool call follows it", async () => {
    let stage = 0
    const meta = { harness: "pi", time: 1000, executionId: 1 }

    const app = open({
      messages: async () => {
        const user: Transcript.Message = {
          id: "u1",
          role: "user",
          metadata: meta,
          parts: [{ type: "text", text: "Check it" }],
        }

        if (stage === 0) return { data: [user], cursor: {} }

        const parts: Transcript.Part[] =
          stage === 1
            ? [{ type: "text", text: "\nChecking" }, tool("s1", "command", "pnpm test", "input-available")]
            : [
                { type: "text", text: "\nChecking" },
                tool("s1", "command", "pnpm test", "output-available"),
                tool("s2", "command", "pnpm check", "input-available"),
              ]

        return { data: [{ id: "a1", role: "assistant", metadata: meta, parts }, user], cursor: {} }
      },
      inbox: async () => [],
    })

    app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={DEMO.chats.retry} />)
    await screen.findByText("Check it")

    app.push(DEMO_MACHINE, {
      type: "session.text.delta",
      data: { sessionId: DEMO.chats.retry, ordinal: 0, delta: "\nChecking" },
    })

    const writes = await screen.findByText("Checking", undefined, SOON)

    stage = 1
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })

    expect(await screen.findByLabelText("Working, pnpm test", undefined, SOON)).toBeTruthy()
    expect(screen.getAllByText("Checking")).toHaveLength(1)
    expect(writes.isConnected).toBe(true)

    stage = 2
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.chats.retry } })

    expect(await screen.findByLabelText("Working, pnpm check", undefined, SOON)).toBeTruthy()
    expect(screen.getAllByText("Checking")).toHaveLength(1)
    expect(writes.isConnected).toBe(true)
  })
})
