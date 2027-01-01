import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { formatDelivery } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import { afterEach, describe, expect, it } from "vitest"

import {
  connected,
  deniedTool,
  edited,
  environmentUpdated,
  notice,
  PEER,
  peer,
  PROJECT,
  recorded,
  RUNNER,
  runningTool,
  say,
  sessions,
  sessionUpdated,
  statuses,
  text,
  thought,
  tool,
  messagePage,
  turnEnded,
  unsupportedPage,
  withPeer,
} from "./fixtures.ts"
import { mount } from "./harness.tsx"

const MESSAGES = `GET /api/experimental/session/${RUNNER}/message`

const SEND = `POST /api/session/${RUNNER}/send`

const last = messagePage(
  [
    say("m3", "user", text("Rebase onto main")),
    say(
      "m4",
      "assistant",
      thought("r1"),
      tool("t1", "read", "src/live.ts"),
      edited("src/live.ts", 3, 1),
      notice("Context compacted"),
      text("Rebased **cleanly**."),
    ),
  ],
  { next: "b1", previous: "a1" },
)

type Answers = ReadonlyArray<readonly [string, object]>

const answers = (more: Answers) => {
  const map = recorded()

  map.set(MESSAGES, last)
  map.set(SEND, { sessionId: RUNNER })

  for (const [key, value] of more) map.set(key, value)

  return map
}

const mounted: Array<ReturnType<typeof mount>> = []

const open = async (more: Answers = [], path = `/p/${PROJECT}/agents/${RUNNER}`, map = answers(more)) => {
  const app = mount(path, map)

  mounted.push(app)
  await waitFor(() => expect(app.connections.length).toBe(1))
  app.push(connected(1))

  return app
}

afterEach(async () => {
  for (const app of mounted.splice(0)) await app.done()
})

const messageReads = (app: ReturnType<typeof mount>) =>
  app.calls.filter((c) => c.route === MESSAGES).map((c) => c.search)

const messageTexts = () =>
  [...document.querySelectorAll<HTMLElement>("[data-slot=chat-turn]")].map((m) => m.textContent?.trim())

describe("Agent view", () => {
  it("opens from the agent tile and shows the header and the last page as chat", async () => {
    const app = await open([], `/p/${PROJECT}/agents`)

    await userEvent.click(await screen.findByRole("link", { name: "Runner" }))

    await screen.findByText("Rebase onto main")
    const header = document.querySelector("[data-slot=chat-view] header") as HTMLElement

    expect(within(header).getByText("Runner")).toBeDefined()
    expect(within(header).getByText("Working")).toBeDefined()
    expect(within(header).getByText("pi")).toBeDefined()
    expect(within(header).getByText("I-1")).toBeDefined()
    expect(within(header).getByText("In loaded messages")).toBeDefined()
    expect(within(header).getByText("+3")).toBeDefined()
    expect(within(header).getByText("−1")).toBeDefined()
    expect(within(header).getByRole("button", { name: "Stop" })).toBeDefined()
    expect(within(header).getByRole("button", { name: "Archive" })).toBeDefined()
    expect(screen.getByText("cleanly").tagName).toBe("STRONG")
    expect(screen.getByText("Reasoning")).toBeDefined()
    expect(screen.getByText("src/live.ts", { selector: "[data-kind=step] *" })).toBeDefined()
    expect(screen.getByText("done")).toBeDefined()
    expect(document.querySelector("[data-kind=edit]")?.textContent).toBe("src/live.ts+3−1")
    expect(screen.getByText("Context compacted")).toBeDefined()
    expect(messageReads(app)).toEqual([""])
  })

  it("marks a finished agent as seen once it is open", async () => {
    const app = await open([], `/p/${PROJECT}/agents`)
    const seen = `POST /api/session/${RUNNER}/mark-seen`

    app.push(sessionUpdated(2, { ...sessions.find((s) => s.sessionId === RUNNER)!, needs: "look" }))
    expect(app.calls.some((c) => c.route === seen)).toBe(false)

    await userEvent.click(await screen.findByRole("link", { name: "Runner" }))
    await waitFor(() => expect(app.calls.some((c) => c.route === seen)).toBe(true))
  })

  it("says why a failed agent stopped, also once it was seen, until it starts again", async () => {
    const app = await open()
    const runner = { ...sessions.find((s) => s.sessionId === RUNNER)!, needs: null }

    app.push(
      sessionUpdated(2, {
        ...runner,
        execution: { executionId: 2, outcome: "failed", summary: "usage limit reached", endedAt: 30 },
      }),
    )
    expect((await screen.findByRole("alert")).textContent).toBe("Stopped with an errorusage limit reached")

    app.push(sessionUpdated(3, { ...runner, execution: { executionId: 3, outcome: null, summary: "", endedAt: null } }))
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })

  it("loads older messages with cursor.next when scrolled up", async () => {
    const app = await open([[`${MESSAGES}?cursor=b1`, messagePage([say("m1", "user", text("Start the spec"))], {})]])

    await screen.findByText("Rebase onto main")
    fireEvent.scroll(document.querySelector("[data-slot=chat-scroll]")!)

    await screen.findByText("Start the spec")
    expect(messageTexts()[0]).toBe("Start the spec")
    expect(messageReads(app)).toEqual(["", "?cursor=b1"])

    fireEvent.scroll(document.querySelector("[data-slot=chat-scroll]")!)
    expect(messageReads(app)).toEqual(["", "?cursor=b1"])
  })

  it("reads with cursor.previous on session.message.updated and merges the repeated last message", async () => {
    const app = await open([
      [
        `${MESSAGES}?cursor=a1`,
        messagePage([say("m4", "assistant", text("Rebased and pushed.")), say("m5", "user", text("Thanks"))], {
          next: "b1",
          previous: "a2",
        }),
      ],
    ])

    await screen.findByText("Rebase onto main")
    app.messagesChanged(RUNNER, 2)

    await screen.findByText("Thanks")
    expect(messageTexts()).toEqual(["Rebase onto main", "Rebased and pushed.", "Thanks"])
    expect(messageReads(app)).toEqual(["", "?cursor=a1"])
  })

  it("starts over when the harness has a new record and the cursor is gone", async () => {
    const map = answers([[`${MESSAGES}?cursor=a1`, new Response(null, { status: 400 })]])
    const app = await open([], undefined, map)

    await screen.findByText("Rebase onto main")
    map.set(MESSAGES, messagePage([say("n1", "user", text("Fresh start"))], { previous: "x1" }))
    app.messagesChanged(RUNNER, 2)

    await screen.findByText("Fresh start")
    expect(messageTexts()).toEqual(["Fresh start"])
  })

  it("shows a step as one line that says how it goes, with nothing to open", async () => {
    const running = say("m6", "assistant", runningTool("t9", "bash", "pnpm check"))
    const map = answers([])

    map.set(MESSAGES, messagePage([running], { previous: "a1" }))
    map.set(
      `${MESSAGES}?cursor=a1`,
      messagePage([say("m6", "assistant", tool("t9", "bash", "pnpm check"))], { previous: "a2" }),
    )
    const app = await open([], undefined, map)

    expect((await screen.findByText("running")).closest("[data-kind=step]")?.textContent).toBe("bashpnpm checkrunning")
    app.messagesChanged(RUNNER, 2)

    expect((await screen.findByText("done")).closest("[data-kind=step]")?.textContent).toBe("bashpnpm checkdone")
    expect(screen.queryByRole("button", { name: /bash/ })).toBeNull()
    expect(messageReads(app)).toEqual(["", "?cursor=a1"])
  })

  it("shows a refused step as not run with the user's words", async () => {
    const map = answers([])

    map.set(
      MESSAGES,
      messagePage(
        [
          say(
            "m7",
            "assistant",
            deniedTool("t10", "Bash", "Make the build folder", "Skip build folder for now."),
            deniedTool("t11", "Bash", "Clean cache"),
          ),
        ],
        { previous: "a1" },
      ),
    )
    await open([], undefined, map)

    await waitFor(() => expect(screen.getAllByText("not run")).toHaveLength(2))
    expect([...document.querySelectorAll<HTMLElement>("[data-kind=step]")].map((el) => el.textContent)).toEqual([
      "BashMake the build foldernot runSkip build folder for now.",
      "BashClean cachenot run",
    ])
    expect(screen.queryByText("failed")).toBeNull()
  })

  it("sends from the composer through session.send and echoes the message until the transcript has it", async () => {
    const app = await open([
      [`${MESSAGES}?cursor=a1`, messagePage([say("m5", "user", text("Also run the tests"))], { previous: "a2" })],
    ])

    await screen.findByText("Rebase onto main")
    await userEvent.type(screen.getByLabelText("Message"), "Also run the tests")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    await waitFor(() => expect(app.calls.filter((c) => c.route === SEND)).toHaveLength(1))
    expect(app.calls.find((c) => c.route === SEND)!.body).toEqual({ text: "Also run the tests", delivery: "queue" })
    expect(screen.getByText("Sent").closest("[data-slot=chat-turn]")?.textContent).toContain("Also run the tests")

    app.messagesChanged(RUNNER, 2)
    await waitFor(() => expect(screen.queryByText("Sent")).toBeNull())
    expect(screen.getAllByText("Also run the tests")).toHaveLength(1)
  })

  it("drops the echoes of queued sends the harness delivered as one prompt", async () => {
    await open([
      [
        `${MESSAGES}?cursor=a1`,
        messagePage([say("m5", "user", text("Run the tests\n\nThen push"))], { previous: "a2" }),
      ],
    ])
    const app = mounted.at(-1)!

    await screen.findByText("Rebase onto main")

    for (const message of ["Run the tests", "Then push"]) {
      await userEvent.type(screen.getByLabelText("Message"), message)
      await userEvent.click(screen.getByRole("button", { name: "Send" }))
      await waitFor(() => expect(app.calls.filter((c) => c.route === SEND).length).toBeGreaterThan(0))
    }

    await waitFor(() => expect(screen.getAllByText("Sent")).toHaveLength(2))
    app.messagesChanged(RUNNER, 2)
    await waitFor(() => expect(screen.queryByText("Sent")).toBeNull())
  })

  it("shows each delivered message whole, with who sent it and its files, not the header the agent got", async () => {
    const build = { type: "plugin", plugin: "build" } as const

    const header = formatDelivery([
      { sender: { type: "user" }, text: "Fix the login\nand the logout" },
      { sender: build, text: "The build is red\nsince noon" },
    ])

    const metadata = { vibest: { ref: "1:0", size: 3 } }

    const delivered: Transcript.Delivered[] = [
      {
        messageId: 1,
        text: "Fix the login\nand the logout",
        files: [{ type: "file", mediaType: "image/png", filename: "shot.png", url: "", providerMetadata: metadata }],
      },
      { messageId: 2, text: "The build is red\nsince noon", sender: build },
    ]

    const batch = { ...say("m3", "user", text(header)), metadata: { harness: "pi", delivered } }
    await open([[MESSAGES, messagePage([batch], { previous: "a1" })]])

    const mine = await screen.findByText(/and the logout/)
    const other = screen.getByText(/since noon/)
    expect(mine.closest("[data-slot=message]")?.getAttribute("data-from")).toBe("me")
    expect(other.closest("[data-slot=message]")?.getAttribute("data-from")).toBe("agent")
    expect(screen.getByText("Message from Vibest · build")).toBeTruthy()
    expect(screen.getByText("shot.png")).toBeTruthy()
    expect(screen.queryByText(/Message from User/)).toBeNull()
  })

  it("matches echoes only as whole messages of a batched prompt, in any order", async () => {
    await open([
      [
        `${MESSAGES}?cursor=a1`,
        messagePage([say("m5", "user", text("run tests before you push"))], { previous: "a2" }),
      ],
      [
        `${MESSAGES}?cursor=a2`,
        messagePage([say("m6", "user", text("run tests before you push\n\npush"))], { previous: "a3" }),
      ],
    ])
    const app = mounted.at(-1)!

    await screen.findByText("Rebase onto main")

    for (const message of ["push", "run tests before you push"]) {
      await userEvent.type(screen.getByLabelText("Message"), message)
      await userEvent.click(screen.getByRole("button", { name: "Send" }))
      await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("Message").value).toBe(""))
    }

    await waitFor(() => expect(screen.getAllByText("Sent")).toHaveLength(2))
    app.messagesChanged(RUNNER, 2)
    await waitFor(() => expect(messageReads(app)).toContain("?cursor=a1"))
    await waitFor(() => expect(screen.getAllByText("Sent")).toHaveLength(1))
    expect(screen.getByText("Sent").closest("[data-slot=chat-turn]")?.textContent).toBe("Sentpush")

    app.messagesChanged(RUNNER, 3)
    await waitFor(() => expect(screen.queryByText("Sent")).toBeNull())
  })

  it("removes the echo and gives the draft back when the send is refused", async () => {
    const map = answers([])

    map.delete(SEND)
    await open([], undefined, map)

    await screen.findByText("Rebase onto main")
    await userEvent.type(screen.getByLabelText("Message"), "Also run the tests")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("Message").value).toBe("Also run the tests"))
    expect(screen.queryByText("Sent")).toBeNull()
  })

  it("keeps the conversation and the draft, and sends, stops and archives only once the agent's machine is back", async () => {
    const map = withPeer()
    const onPeer = sessions.filter((s) => s.sessionId === RUNNER).map((s) => ({ ...s, environmentId: PEER }))

    map.set("GET /api/session", { data: [], cursor: {}, environments: [] })
    map.set(`GET /api/session@${PEER}`, { data: onPeer, cursor: {}, environments: [] })
    map.set(MESSAGES, last)
    const app = await open([], `/p/${PROJECT}/agents/${RUNNER}?env=${PEER}`, map)

    app.push(connected(2, PEER))
    await screen.findByText("Rebase onto main")
    await userEvent.type(screen.getByLabelText("Message"), "Also run the tests")

    const off = () =>
      ["Send", "Stop", "Archive"].filter((name) => screen.getByRole("button", { name }).hasAttribute("disabled"))

    const draft = () => screen.getByLabelText<HTMLTextAreaElement>("Message").value

    app.push(environmentUpdated(3, { ...peer, status: "unreachable" }))
    await waitFor(() => expect(off()).toEqual(["Send", "Stop", "Archive"]))
    expect(draft()).toBe("Also run the tests")
    expect(screen.getByText("Rebase onto main")).toBeDefined()

    app.push(environmentUpdated(4, peer))
    await waitFor(() => expect(off()).toEqual([]))
    expect(draft()).toBe("Also run the tests")
  })

  it("shows the task and the latest reply, with newer live replies, when the harness has no transcript yet", async () => {
    const app = await open([
      [MESSAGES, unsupportedPage("pi")],
      [
        `GET /api/session/${RUNNER}`,
        {
          session: { ...sessions.find((s) => s.sessionId === RUNNER)!, task: "Rebase **feat/live** onto main" },
          reply: { executionId: 1, outcome: "completed", text: "Rebased feat/live", failure: null, endedAt: 1 },
        },
      ],
    ])

    expect(await screen.findByText("Rebased feat/live")).toBeDefined()
    expect(screen.getByText("feat/live", { selector: "strong" })).toBeDefined()
    expect(screen.queryByText("Vibest cannot read pi transcripts yet")).toBeNull()

    app.push(turnEnded(5, RUNNER, "Pushed feat/live"))

    expect(await screen.findByText("Pushed feat/live")).toBeDefined()

    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "Open the PR")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() => expect(app.calls.some((c) => c.route === SEND)).toBe(true))

    expect(screen.queryByText("Sent")).toBeNull()
  })

  it("keeps the chat when one step of a normal conversation is an unsupported notice", async () => {
    await open([
      [
        MESSAGES,
        messagePage(
          [
            say("m1", "user", text("Open the docs")),
            say(
              "m2",
              "assistant",
              { type: "data-vibest-notice", data: { kind: "unsupported", text: "BROWSER_ACTION is not shown yet" } },
              text("Opened the docs."),
            ),
          ],
          { previous: "a1" },
        ),
      ],
    ])

    expect(await screen.findByText("Opened the docs.")).toBeDefined()
    expect(screen.getByText("BROWSER_ACTION is not shown yet")).toBeDefined()
    expect(screen.getByText("Open the docs")).toBeDefined()
    expect(screen.queryByText("Latest reply")).toBeNull()
  })

  it("wraps the header's branch, counts and buttons at phone width instead of painting over each other", async () => {
    const branch = "feat/web-chat-additions-with-a-long-branch-name"

    window.innerWidth = 375
    window.dispatchEvent(new Event("resize"))
    await open([
      [
        "GET /api/session/status",
        {
          ...statuses,
          [RUNNER]: { ...statuses[RUNNER], git: { type: "known", branch, pushed: true, saved: true, why: "" } },
        },
      ],
    ])

    await screen.findByText("Rebase onto main")
    const name = await screen.findByText(branch)
    const meta = name.closest("[data-slot=agent-header-meta]") as HTMLElement

    expect(meta.className).toContain("flex-wrap")
    expect(name.className).toContain("truncate")
    expect(name.className).not.toContain("whitespace-nowrap")
    expect(within(meta).getByText("In loaded messages")).toBeDefined()
    expect(within(meta).getByRole("button", { name: "Stop" })).toBeDefined()
  })
})
