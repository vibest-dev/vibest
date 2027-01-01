import { act, cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Api, SessionDetail, VibestAutomation } from "@vibest/app-api/api"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { demoAutomations } from "@vibest/app-api/demo-data"
import { Alert } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AutomationDetail, AutomationList } from "../src/screens/automation.tsx"
import { went } from "./expo-router.tsx"
import { button, closeMounted, inOrder, open } from "./harness.tsx"

afterEach(closeMounted)

const sessionDetail = (
  sessionId: string,
  environmentId: string,
  state: "stopped" | "archived",
  title: string,
): SessionDetail => ({
  session: {
    environmentId,
    sessionId,
    projectId: DEMO.vibest,
    parentSessionId: null,
    title,
    agent: "general",
    harness: "pi",
    provider: null,
    model: null,
    runtime: "hc",
    directory: "/work",
    terminal: null,
    to: [],
    task: null,
    execution: null,
    state,
    createdAt: 1,
    activeAt: 1,
  },
  reply: null,
})

const show = async (
  change: Partial<VibestAutomation>,
  overrides: Partial<Api> = {},
  waitForText = "Ship 1.4, the session that created it",
) => {
  cleanup()

  const [gate] = demoAutomations(Date.now())
  const item = { ...gate!, environmentId: DEMO_MACHINE, ...change }

  open({
    automations: async (environmentId) => (environmentId === DEMO_MACHINE ? [item] : []),
    ...overrides,
  }).show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)
  await screen.findByText(waitForText)
}

describe("phone automations", () => {
  it("pauses an automation and runs one now", async () => {
    const app = open()
    const user = userEvent.setup()
    const list = app.show(<AutomationList />)

    const gate = await button("PR gate")

    expect(within(gate).getByText(/Next run/)).toBeTruthy()
    list.unmount()

    const detail = app.show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)

    expect(await screen.findByText("Ship 1.4, the session that created it")).toBeTruthy()
    expect(screen.getByText("Sends to")).toBeTruthy()
    expect(screen.queryByText("Now")).toBeNull()
    inOrder(["Pause", "Run now", "Open session", "Remove"])
    await user.click(await button("Open session"))
    expect(app.pushed).toEqual([`/agent/${DEMO_MACHINE}/${DEMO.vibest}/${DEMO.release}`])
    await user.click(await button("Pause"))
    expect(await button("Resume")).toBeTruthy()
    detail.unmount()

    app.show(<AutomationDetail automationId={DEMO.digest} environmentId={DEMO_MACHINE} />)
    await screen.findByText("Summarise yesterday's merged PRs")
    await user.click(await button("Run now"))
    expect(await screen.findByText(/^now · /)).toBeTruthy()
  })

  it("says once when an automation ran and to whom it sent, and keeps its output and errors", async () => {
    await show({ status: "done", lastOutput: `Sent prompt to ${DEMO.release}` })
    expect(screen.getByText("Last run")).toBeTruthy()
    expect(screen.getByText("Finished")).toBeTruthy()
    expect(screen.queryByText("Done")).toBeNull()
    expect(screen.queryByText("Now")).toBeNull()
    expect(screen.queryByText("Last output")).toBeNull()
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(await button("Open session")).toBeTruthy()
    expect(await button("Remove")).toBeTruthy()

    const target = { type: "send", sessionId: DEMO.reviewer } as const

    await show({ target, lastOutput: `Sent prompt to ${DEMO.reviewer}` }, {}, "Reviewer")
    expect(screen.queryByText("Last output")).toBeNull()

    await show({ target, lastOutput: `Sent prompt to ${DEMO.release}` }, {}, "Reviewer")
    expect(screen.getByText("Sent")).toBeTruthy()

    await show({ status: "active" })
    expect(screen.queryByText("Now")).toBeNull()
    expect(screen.getByText(/^Next run /)).toBeTruthy()
    expect(screen.getByText("CI green on 431fcee")).toBeTruthy()

    await show({ status: "paused", lastOutcome: "failed", lastOutput: "The session was archived" })
    expect(screen.queryByText("Now")).toBeNull()
    expect(screen.getByText("Last run failed")).toBeTruthy()
    expect(screen.getByText("The session was archived")).toBeTruthy()
    expect(await button("Remove")).toBeTruthy()
  })

  it("hides Resume and Run now for an archived target, names no raw id, and confirms before removing", async () => {
    const removed: string[] = []
    const user = userEvent.setup()

    const alert = vi
      .spyOn(Alert, "alert")
      .mockImplementation((_t, _m, buttons) => buttons?.find((each) => each.text === "Remove")?.onPress?.())

    try {
      const archivedId = "ses_000000000099FixtureFixture"

      await show(
        {
          status: "paused",
          actor: { type: "session", environmentId: DEMO_MACHINE, sessionId: archivedId },
          target: { type: "send", sessionId: archivedId },
          lastOutput: `${archivedId} was archived; run a new session`,
        },
        {
          removeAutomation: async ({ automationId }) => {
            removed.push(automationId)
          },
          session: async (sessionId, environmentId) => sessionDetail(sessionId, environmentId, "archived", "Old kiln"),
        },
        "Old kiln",
      )

      expect(screen.getByText("The agent it sends to was archived.")).toBeTruthy()
      expect(screen.queryByText(new RegExp(archivedId))).toBeNull()
      expect(screen.queryByRole("button", { name: "Resume" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()

      const backBefore = went.back

      await user.click(await button("Remove"))
      expect(alert).toHaveBeenCalledWith(
        "Remove PR gate?",
        "It leaves the list and cannot be restored.",
        expect.any(Array),
      )
      await waitFor(() => expect(removed).toEqual([DEMO.gate]))
      expect(went.back).toBe(backBefore + 1)
    } finally {
      alert.mockRestore()
    }
  })

  it("resolves a unique prefix target without looking up sessions, and treats an expired paused one-time run as finished", async () => {
    const session = vi.fn<Api["session"]>(async (sessionId, environmentId) =>
      sessionDetail(sessionId, environmentId, "stopped", "Unexpected"),
    )

    await show(
      { status: "active", target: { type: "send", sessionId: DEMO.reviewer.slice(0, 16) } },
      { session },
      "Reviewer",
    )
    expect(await button("Run now")).toBeTruthy()
    expect(await button("Open session")).toBeTruthy()
    expect(session).not.toHaveBeenCalled()

    await show({ status: "paused", trigger: { type: "at", at: "2026-01-01T00:00:00Z" }, nextDueAt: 1 })
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(await button("Remove")).toBeTruthy()
  })

  it("updates to Target archived when a stopped target is archived while open, and keeps failed lookups unknown", async () => {
    const targetId = "ses_000000000098FixtureFixture"
    const [gate] = demoAutomations(Date.now())
    const { lastRunAt: _lastRunAt, lastOutcome: _lastOutcome, ...rest } = gate!

    const item: VibestAutomation = {
      ...rest,
      environmentId: DEMO_MACHINE,
      status: "active",
      nextDueAt: Date.now() + 5 * 60_000,
      actor: { type: "session", environmentId: DEMO_MACHINE, sessionId: targetId },
      target: { type: "send", sessionId: targetId },
    }

    let state: "stopped" | "archived" = "stopped"

    const app = open({
      automations: async (environmentId) => (environmentId === DEMO_MACHINE ? [item] : []),
      session: async (sessionId, environmentId) => sessionDetail(sessionId, environmentId, state, "Kiln monitor"),
    })

    const detail = app.show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)

    expect(await screen.findByText("Kiln monitor")).toBeTruthy()
    expect(screen.getByText("Active")).toBeTruthy()
    expect(screen.getByText(/^Next run /)).toBeTruthy()
    expect(await button("Pause")).toBeTruthy()
    expect(await button("Run now")).toBeTruthy()

    state = "archived"
    act(() => {
      app.push(DEMO_MACHINE, { type: "session.removed", data: { sessionId: targetId, projectId: DEMO.vibest } })
    })

    expect(await screen.findByText("Target archived")).toBeTruthy()
    expect(screen.queryByText("Active")).toBeNull()
    expect(screen.queryByText(/Next run/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(await button("Remove")).toBeTruthy()
    detail.unmount()

    const list = app.show(<AutomationList />)

    await screen.findByText("Target archived")
    const row = await button("PR gate")

    expect(within(row).getByText(/Never ran/)).toBeTruthy()
    expect(screen.queryByText("Active")).toBeNull()
    expect(within(row).queryByText(/Next run/)).toBeNull()
    list.unmount()

    let failed = false

    await show(
      {
        status: "active",
        actor: { type: "session", environmentId: DEMO_MACHINE, sessionId: targetId },
        target: { type: "send", sessionId: targetId },
      },
      {
        session: async () => {
          failed = true
          throw new Error("offline")
        },
      },
      "another agent",
    )
    await waitFor(() => expect(failed).toBe(true))
    expect(screen.getByText("Active")).toBeTruthy()
    expect(await button("Pause")).toBeTruthy()
    expect(await button("Run now")).toBeTruthy()
    expect(await button("Remove")).toBeTruthy()
    expect(screen.queryByText("Target archived")).toBeNull()
  })

  it("confirms and removes an active automation without pausing first", async () => {
    const removed: string[] = []
    const user = userEvent.setup()

    const alert = vi
      .spyOn(Alert, "alert")
      .mockImplementation((_t, _m, buttons) => buttons?.find((each) => each.text === "Remove")?.onPress?.())

    try {
      await show(
        { status: "active" },
        {
          removeAutomation: async ({ automationId }) => {
            removed.push(automationId)
          },
        },
      )

      expect(await button("Pause")).toBeTruthy()
      const backBefore = went.back

      await user.click(await button("Remove"))
      expect(alert).toHaveBeenCalledWith(
        "Remove PR gate?",
        "It leaves the list and cannot be restored.",
        expect.any(Array),
      )
      await waitFor(() => expect(removed).toEqual([DEMO.gate]))
      expect(went.back).toBe(backBefore + 1)
    } finally {
      alert.mockRestore()
    }
  })
})
