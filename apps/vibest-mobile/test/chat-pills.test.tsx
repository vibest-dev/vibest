import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Api } from "@vibest/app-api/api"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import type { Waiting as WaitingItem } from "@vibest/app-api/messages"
import { Environment } from "@vibest/schema/environment"
import type { InboxItem } from "@vibest/schema/inbox-item"
import { Session } from "@vibest/schema/session"
import { Keyboard } from "react-native"
import { afterEach, describe, expect, it, vi } from "vitest"

import { WaitingPopover } from "../src/chat/waiting.tsx"
import { AgentScreen } from "../src/screens/agent.tsx"
import { ThemeProvider } from "../src/theme.ts"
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

const otherWait = (
  id: number,
  title: string,
  text: string,
  delivery: InboxItem.Info["delivery"] = "queue",
): InboxItem.Info => ({
  id,
  type: "user",
  payload: { text, files: [] },
  delivery,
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
        ownWait(10, "Then tag the release."),
        otherWait(11, "Reviewer", "The release notes are ready."),
        otherWait(12, "Live state", "The tests pass on both."),
      ],
    })

    const agents = await button("2 agents · 1 working")
    const todo = await button("Read each change before it goes in · 3 of 5")
    const waiting = await button("2 messages waiting")
    const own = await screen.findByText("Then tag the release.")
    const row = screen.getByTestId("progress")

    expect(getComputedStyle(row).flexDirection).toBe("row")
    expect(getComputedStyle(row).overflowX).toBe("auto")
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
    expect(getComputedStyle(popover).bottom).not.toBe("100%")
    expect(row.parentElement?.contains(popover)).toBe(false)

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
    let items: InboxItem.Info[] = [otherWait(11, "Reviewer", "The release notes are ready.")]

    const app = showAgent(DEMO.release, { inbox: async () => items })

    await user.click(await button("1 message waiting"))
    expect(await screen.findByTestId("waiting-popover")).toBeTruthy()

    await user.click(await button("2 agents · 1 working"))
    await waitFor(() => expect(screen.queryByTestId("waiting-popover")).toBeNull())
    expect(await screen.findByText("Its agents")).toBeTruthy()
    await user.click(await button("Close"))

    await user.click(await button("1 message waiting"))
    expect(await screen.findByTestId("waiting-popover")).toBeTruthy()

    items = []
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.release } })
    await waitFor(() => expect(screen.queryByTestId("waiting-popover")).toBeNull(), { timeout: 10_000 })

    items = [otherWait(12, "Live state", "A new report arrived.")]
    app.push(DEMO_MACHINE, { type: "session.message.updated", data: { sessionId: DEMO.release } })
    await screen.findByRole("button", { name: "1 message waiting" }, { timeout: 10_000 })
    expect(screen.queryByTestId("waiting-popover")).toBeNull()
  })

  it("shows the waiting list before heights are measured and hides it when measured room is zero", () => {
    const message: WaitingItem = {
      id: 11,
      delivery: "queue",
      sender: {
        type: "session",
        environmentId: Environment.Id.make(DEMO_MACHINE),
        sessionId: Session.Id.make(DEMO.runner),
        agent: "reviewer",
        title: "Reviewer",
      },
      text: "The release notes are ready.",
      files: [],
    }

    const { rerender } = render(
      <ThemeProvider>
        <WaitingPopover
          disabled={false}
          maxHeight={undefined}
          messages={[message]}
          onEdit={() => undefined}
          onNow={() => undefined}
        />
      </ThemeProvider>,
    )

    expect(screen.getByTestId("waiting-popover")).toBeTruthy()
    expect(screen.getByText("The release notes are ready.")).toBeTruthy()

    rerender(
      <ThemeProvider>
        <WaitingPopover
          disabled={false}
          maxHeight={0}
          messages={[message]}
          onEdit={() => undefined}
          onNow={() => undefined}
        />
      </ThemeProvider>,
    )

    expect(screen.queryByTestId("waiting-popover")).toBeNull()
  })

  it("wraps a colleague's waiting message and lets the person send it now", async () => {
    const user = userEvent.setup()
    const steered: number[] = []

    const report =
      "Handoff complete: Crate Picker logged US mono in crates.txt and Sound Desk updated listening.txt with both booths."

    showAgent(DEMO.release, {
      inbox: async () => [
        otherWait(21, "Sound Desk", report),
        otherWait(22, "Crate Picker", "Already steering.", "steer"),
      ],
      steer: async ({ inboxId }) => {
        steered.push(inboxId)
      },
    })

    await user.click(await button("2 messages waiting"))

    const words = await screen.findByText(report)

    expect(getComputedStyle(words).whiteSpace).toBe("pre-wrap")
    expect(getComputedStyle(words).textOverflow).not.toBe("ellipsis")
    expect(screen.queryByRole("button", { name: "Edit the waiting message" })).toBeNull()

    const sendNow = screen.getAllByRole("button", { name: "Send the waiting message now" })

    expect(sendNow).toHaveLength(1)
    await user.click(sendNow[0]!)
    await waitFor(() => expect(steered).toEqual([21]))
  })

  it("lets the person edit and send now from a waiting list that sits in its own overlay box", async () => {
    const user = userEvent.setup()
    const edited: number[] = []
    const steered: number[] = []

    showAgent(DEMO.release, {
      inbox: async () => [
        ownWait(31, "Earlier own follow-up."),
        ownWait(32, "Second own follow-up."),
        ownWait(33, "Third own follow-up."),
        ownWait(34, "Fourth own follow-up."),
      ],
      takeBack: async ({ inboxId }) => {
        edited.push(inboxId)

        return null
      },
      steer: async ({ inboxId }) => {
        steered.push(inboxId)
      },
    })

    await user.click(await button("1 message waiting"))

    const popover = await screen.findByTestId("waiting-popover")
    const progress = screen.getByTestId("progress")

    expect(progress.parentElement?.contains(popover)).toBe(false)
    expect(getComputedStyle(popover).bottom).not.toBe("100%")

    await user.click(within(popover).getByRole("button", { name: "Send the waiting message now" }))
    await waitFor(() => expect(steered).toEqual([31]))

    await user.click(within(popover).getByRole("button", { name: "Edit the waiting message" }))
    await waitFor(() => expect(edited).toEqual([31]))
  })

  it("opens the details sheet from the to-do pill too", async () => {
    const user = userEvent.setup()

    showAgent(DEMO.release)
    await user.click(await button("Read each change before it goes in · 3 of 5"))
    expect(await screen.findByText("Write the notes")).toBeTruthy()
    expect(screen.getByText("Its agents")).toBeTruthy()
  })

  it("renders no pill row when there is nothing to show", async () => {
    showAgent(DEMO.runner, { inbox: async () => [] })
    await screen.findByText("Ran the web and phone tests")
    expect(screen.queryByTestId("progress")).toBeNull()
  })
})
