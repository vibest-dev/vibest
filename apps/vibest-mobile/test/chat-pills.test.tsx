import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Api } from "@vibest/app-api/api"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { Environment } from "@vibest/schema/environment"
import type { InboxItem } from "@vibest/schema/inbox-item"
import { Session } from "@vibest/schema/session"
import { Keyboard } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AgentScreen } from "../src/screens/agent.tsx"
import { button, closeMounted, open } from "./harness.tsx"

const showAgent = (sessionId: string, own?: Partial<Api>) => {
  const app = open(own)

  app.show(<AgentScreen environmentId={DEMO_MACHINE} sessionId={sessionId} />)

  return app
}

const ownWait = (id: number, text: string): InboxItem.Info => ({
  id,
  type: "user",
  payload: { text, files: [] },
  delivery: "queue",
  sender: { type: "user" },
  time: { created: 1 },
})

const otherWait = (id: number, title: string, text: string): InboxItem.Info => ({
  id,
  type: "user",
  payload: { text, files: [] },
  delivery: "queue",
  sender: {
    type: "session",
    environmentId: Environment.Id.make(DEMO_MACHINE),
    sessionId: Session.Id.make(DEMO.runner),
    agent: "reviewer",
    title,
  },
  time: { created: 1 },
})

afterEach(closeMounted)

describe("the row of pills over the chat field", () => {
  it("puts agents, to-do and waiting messages in one row and floats the waiting list", async () => {
    const user = userEvent.setup()

    showAgent(DEMO.release, {
      inbox: async () => [
        ownWait(1, "Then tag the release."),
        otherWait(2, "Reviewer", "The release notes are ready."),
        otherWait(3, "Live state", "The tests pass on both."),
      ],
    })

    const agents = await button("2 helpers · 1 working")
    const todo = await button("Read each change before it goes in · 3 of 5")
    const waiting = await button("2 messages waiting")
    const own = await screen.findByText("Then tag the release.")
    const row = screen.getByTestId("progress")

    expect(getComputedStyle(row).flexDirection).toBe("row")
    expect(getComputedStyle(row).flexWrap).toBe("nowrap")
    expect(agents.compareDocumentPosition(todo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(todo.compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(waiting.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByTestId("waiting-popover")).toBeNull()

    const dismiss = vi.spyOn(Keyboard, "dismiss")

    await user.click(waiting)

    const popover = await screen.findByTestId("waiting-popover")

    expect(dismiss).toHaveBeenCalledTimes(1)
    expect(screen.getByText("The release notes are ready.")).toBeTruthy()
    expect(screen.getByText("The tests pass on both.")).toBeTruthy()
    expect(getComputedStyle(popover).position).toBe("absolute")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("waiting-popover")).toBeNull())

    await user.click(waiting)
    expect(await screen.findByTestId("waiting-popover")).toBeTruthy()
    expect(dismiss).toHaveBeenCalledTimes(2)
    await user.click(screen.getByTestId("waiting-backdrop"))
    await waitFor(() => expect(screen.queryByTestId("waiting-popover")).toBeNull())
    dismiss.mockRestore()
  })

  it("closes the floating list when About opens and does not reopen when messages return", async () => {
    const user = userEvent.setup()
    let items: InboxItem.Info[] = [otherWait(2, "Reviewer", "The release notes are ready.")]

    const app = showAgent(DEMO.release, { inbox: async () => items })

    await user.click(await button("1 message waiting"))
    expect(await screen.findByTestId("waiting-popover")).toBeTruthy()

    await user.click(await button("2 helpers · 1 working"))
    await waitFor(() => expect(screen.queryByTestId("waiting-popover")).toBeNull())
    expect(await screen.findByText("Its helpers")).toBeTruthy()
    await user.click(await button("Close"))

    await user.click(await button("1 message waiting"))
    expect(await screen.findByTestId("waiting-popover")).toBeTruthy()

    items = []
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.release } })
    await waitFor(() => expect(screen.queryByTestId("waiting-popover")).toBeNull(), { timeout: 10_000 })

    items = [otherWait(3, "Live state", "A new report arrived.")]
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.release } })
    await screen.findByRole("button", { name: "1 message waiting" }, { timeout: 10_000 })
    expect(screen.queryByTestId("waiting-popover")).toBeNull()
  })

  it("opens the details sheet from the to-do pill too", async () => {
    const user = userEvent.setup()

    showAgent(DEMO.release)
    await user.click(await button("Read each change before it goes in · 3 of 5"))
    expect(await screen.findByText("Write the notes")).toBeTruthy()
    expect(screen.getByText("Its helpers")).toBeTruthy()
  })

  it("renders no pill row when there is nothing to show", async () => {
    showAgent(DEMO.runner, { inbox: async () => [] })
    await screen.findByText("Ran the web and phone tests")
    expect(screen.queryByTestId("progress")).toBeNull()
  })
})
