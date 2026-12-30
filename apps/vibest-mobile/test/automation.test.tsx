import { cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Api, VibestAutomation } from "@vibest/app-api/api"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { demoAutomations } from "@vibest/app-api/demo-data"
import { Alert } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AutomationDetail, AutomationList } from "../src/screens/automation.tsx"
import { went } from "./expo-router.tsx"
import { mount } from "./harness.tsx"

const mounted: Array<ReturnType<typeof mount>> = []

const open = (own?: Partial<Api>) => {
  const app = mount(own)

  mounted.push(app)

  return app
}

const button = (name: string | RegExp) => screen.findByRole("button", { name })

const inOrder = (names: readonly (string | RegExp)[]) => {
  const found = names.map((name) => screen.getByText(name))

  for (const [i, node] of found.slice(1).entries())
    expect(found[i]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
}

afterEach(async () => {
  cleanup()
  vi.useRealTimers()

  const apps = mounted.splice(0)

  for (const app of apps) await app.done()

  expect(apps.flatMap((app) => app.failures)).toEqual([])
})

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
    inOrder(["Pause", "Run now", "Open session"])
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
    const [gate] = demoAutomations(Date.now())

    const show = async (change: Partial<VibestAutomation>, receiver = "Ship 1.4, the session that created it") => {
      cleanup()

      const item = { ...gate!, environmentId: DEMO_MACHINE, ...change }

      open({
        automations: async (environmentId) => (environmentId === DEMO_MACHINE ? [item] : []),
        ended: async () => [],
      }).show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)
      await screen.findByText(receiver)
      expect(screen.getByText("Last run")).toBeTruthy()
    }

    await show({ status: "done", lastOutput: `Sent prompt to ${DEMO.release}` })
    expect(screen.getByText("Finished")).toBeTruthy()
    expect(screen.queryByText("Done")).toBeNull()
    expect(screen.queryByText("Now")).toBeNull()
    expect(screen.queryByText("Last output")).toBeNull()
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(await button("Open session")).toBeTruthy()
    expect(await button("Remove")).toBeTruthy()

    const target = { type: "send", sessionId: DEMO.reviewer } as const

    await show({ target, lastOutput: `Sent prompt to ${DEMO.reviewer}` }, "Reviewer")
    expect(screen.queryByText("Last output")).toBeNull()

    await show({ target, lastOutput: `Sent prompt to ${DEMO.release}` }, "Reviewer")
    expect(screen.getByText(`Sent prompt to ${DEMO.release}`)).toBeTruthy()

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
    const [gate] = demoAutomations(Date.now())
    const removed: string[] = []
    const user = userEvent.setup()

    const alert = vi
      .spyOn(Alert, "alert")
      .mockImplementation((_t, _m, buttons) => buttons?.find((each) => each.text === "Remove")?.onPress?.())

    try {
      const archivedId = "ses_000000000099FixtureFixture"

      const archivedItem: VibestAutomation = {
        ...gate!,
        environmentId: DEMO_MACHINE,
        status: "paused",
        actor: { type: "session", environmentId: DEMO_MACHINE, sessionId: archivedId },
        target: { type: "send", sessionId: archivedId },
        lastOutput: `${archivedId} was archived; run a new session`,
      }

      open({
        automations: async (environmentId) => (environmentId === DEMO_MACHINE ? [archivedItem] : []),
        ended: async () => [],
        removeAutomation: async ({ automationId }) => {
          removed.push(automationId)
        },
      }).show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)

      await screen.findByText("an archived agent")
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

  it("resolves a unique prefix target without asking for ended sessions, and treats an expired paused one-time run as finished", async () => {
    const [gate] = demoAutomations(Date.now())
    const ended = vi.fn<Api["ended"]>(async () => [])

    const prefixTarget: VibestAutomation = {
      ...gate!,
      environmentId: DEMO_MACHINE,
      status: "active",
      target: { type: "send", sessionId: DEMO.reviewer.slice(0, 16) },
    }

    open({
      automations: async (environmentId) => (environmentId === DEMO_MACHINE ? [prefixTarget] : []),
      ended,
    }).show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)

    await screen.findByText("Reviewer")
    expect(await button("Run now")).toBeTruthy()
    expect(await button("Open session")).toBeTruthy()
    expect(ended).not.toHaveBeenCalled()

    cleanup()

    const expiredOnce: VibestAutomation = {
      ...gate!,
      environmentId: DEMO_MACHINE,
      status: "paused",
      trigger: { type: "at", at: "2026-01-01T00:00:00Z" },
      nextDueAt: 1,
    }

    open({
      automations: async (environmentId) => (environmentId === DEMO_MACHINE ? [expiredOnce] : []),
    }).show(<AutomationDetail automationId={DEMO.gate} environmentId={DEMO_MACHINE} />)

    await screen.findByText("Ship 1.4, the session that created it")
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(await button("Remove")).toBeTruthy()
  })
})
