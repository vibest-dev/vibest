import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"

import {
  connected,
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
  transcriptChanged,
  transcriptPage,
  turnEnded,
  unsupportedPage,
  withPeer,
} from "./fixtures.ts"
import { mount } from "./harness.tsx"

const TRANSCRIPT = `GET /api/experimental/session/${RUNNER}/transcript`

const SEND = `POST /api/session/${RUNNER}/send`

const last = transcriptPage(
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
  { before: "b1", after: "a1" },
)

type Answers = ReadonlyArray<readonly [string, object]>

const answers = (more: Answers) => {
  const map = recorded()

  map.set(TRANSCRIPT, last)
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

const transcriptReads = (app: ReturnType<typeof mount>) =>
  app.calls.filter((c) => c.route === TRANSCRIPT).map((c) => c.search)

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
    expect(screen.getByText("src/live.ts", { selector: "[data-slot=chat-fold] *" })).toBeDefined()
    expect(screen.getByText("done")).toBeDefined()
    expect(document.querySelector("[data-kind=edit]")?.textContent).toBe("src/live.ts+3−1")
    expect(screen.getByText("Context compacted")).toBeDefined()
    expect(transcriptReads(app)).toEqual([""])
  })

  it("marks a finished agent as seen once it is open", async () => {
    const app = await open([], `/p/${PROJECT}/agents`)
    const seen = `POST /api/session/${RUNNER}/mark-seen`

    app.push(sessionUpdated(2, { ...sessions.find((s) => s.sessionId === RUNNER)!, needs: "look" }))
    expect(app.calls.some((c) => c.route === seen)).toBe(false)

    await userEvent.click(await screen.findByRole("link", { name: "Runner" }))
    await waitFor(() => expect(app.calls.some((c) => c.route === seen)).toBe(true))
  })

  it("loads older pages with before when scrolled up", async () => {
    const app = await open([
      [`${TRANSCRIPT}?before=b1`, transcriptPage([say("m1", "user", text("Start the spec"))], {})],
    ])

    await screen.findByText("Rebase onto main")
    fireEvent.scroll(document.querySelector("[data-slot=chat-scroll]")!)

    await screen.findByText("Start the spec")
    expect(messageTexts()[0]).toBe("Start the spec")
    expect(transcriptReads(app)).toEqual(["", "?before=b1"])

    fireEvent.scroll(document.querySelector("[data-slot=chat-scroll]")!)
    expect(transcriptReads(app)).toEqual(["", "?before=b1"])
  })

  it("reads with after on session.transcript.changed and merges the repeated last message", async () => {
    const app = await open([
      [
        `${TRANSCRIPT}?after=a1`,
        transcriptPage([say("m4", "assistant", text("Rebased and pushed.")), say("m5", "user", text("Thanks"))], {
          before: "b1",
          after: "a2",
        }),
      ],
    ])

    await screen.findByText("Rebase onto main")
    app.push(transcriptChanged(2, RUNNER))

    await screen.findByText("Thanks")
    expect(messageTexts()).toEqual(["Rebase onto main", "Rebased and pushed.", "Thanks"])
    expect(transcriptReads(app)).toEqual(["", "?after=a1"])
  })

  it("starts over when the after page says the transcript was replaced", async () => {
    const app = await open([
      [`${TRANSCRIPT}?after=a1`, transcriptPage([say("n1", "user", text("Fresh start"))], { after: "x1" }, true)],
    ])

    await screen.findByText("Rebase onto main")
    app.push(transcriptChanged(2, RUNNER))

    await screen.findByText("Fresh start")
    expect(messageTexts()).toEqual(["Fresh start"])
  })

  it("fetches a tool's content with part when it is expanded", async () => {
    const app = await open([
      [
        `${TRANSCRIPT}?part=t1`,
        {
          part: tool("t1", "read", "src/live.ts", "export class LiveStore {}"),
        },
      ],
    ])

    await screen.findByText("Rebase onto main")
    expect(transcriptReads(app)).toEqual([""])
    await userEvent.click(screen.getByRole("button", { name: /read/ }))

    await screen.findByText("export class LiveStore {}")
    expect(transcriptReads(app)).toEqual(["", "?part=t1"])
  })

  it("sends from the composer through session.send and echoes the message until the transcript has it", async () => {
    const app = await open([
      [`${TRANSCRIPT}?after=a1`, transcriptPage([say("m5", "user", text("Also run the tests"))], { after: "a2" })],
    ])

    await screen.findByText("Rebase onto main")
    await userEvent.type(screen.getByLabelText("Message"), "Also run the tests")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    await waitFor(() => expect(app.calls.filter((c) => c.route === SEND)).toHaveLength(1))
    expect(app.calls.find((c) => c.route === SEND)!.body).toEqual({ text: "Also run the tests", delivery: "queue" })
    expect(screen.getByText("Sent").closest("[data-slot=chat-turn]")?.textContent).toContain("Also run the tests")

    app.push(transcriptChanged(2, RUNNER))
    await waitFor(() => expect(screen.queryByText("Sent")).toBeNull())
    expect(screen.getAllByText("Also run the tests")).toHaveLength(1)
  })

  it("reads a tool's content again once the tool finishes", async () => {
    const running = say("m6", "assistant", runningTool("t9", "bash", "pnpm check"))
    const map = answers([])

    map.set(TRANSCRIPT, transcriptPage([running], { after: "a1" }))
    map.set(`${TRANSCRIPT}?part=t9`, { part: runningTool("t9", "bash", "pnpm check") })
    map.set(
      `${TRANSCRIPT}?after=a1`,
      transcriptPage([say("m6", "assistant", tool("t9", "bash", "pnpm check"))], { after: "a2" }),
    )
    const app = await open([], undefined, map)

    await userEvent.click(await screen.findByRole("button", { name: /running/ }))
    await waitFor(() => expect(transcriptReads(app)).toContain("?part=t9"))

    map.set(`${TRANSCRIPT}?part=t9`, { part: tool("t9", "bash", "pnpm check", "126 successful") })
    app.push(transcriptChanged(2, RUNNER))

    await screen.findByText("126 successful")
    expect(transcriptReads(app).filter((search) => search === "?part=t9")).toHaveLength(2)
  })

  it("drops the echoes of queued sends the harness delivered as one prompt", async () => {
    await open([
      [
        `${TRANSCRIPT}?after=a1`,
        transcriptPage([say("m5", "user", text("Run the tests\n\nThen push"))], { after: "a2" }),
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
    app.push(transcriptChanged(2, RUNNER))
    await waitFor(() => expect(screen.queryByText("Sent")).toBeNull())
  })

  it("matches echoes only as whole messages of a batched prompt, in any order", async () => {
    await open([
      [
        `${TRANSCRIPT}?after=a1`,
        transcriptPage([say("m5", "user", text("run tests before you push"))], { after: "a2" }),
      ],
      [
        `${TRANSCRIPT}?after=a2`,
        transcriptPage([say("m6", "user", text("run tests before you push\n\npush"))], { after: "a3" }),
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
    app.push(transcriptChanged(2, RUNNER))
    await waitFor(() => expect(transcriptReads(app)).toContain("?after=a1"))
    await waitFor(() => expect(screen.getAllByText("Sent")).toHaveLength(1))
    expect(screen.getByText("Sent").closest("[data-slot=chat-turn]")?.textContent).toBe("Sentpush")

    app.push(transcriptChanged(3, RUNNER))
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
    map.set(TRANSCRIPT, last)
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
      [TRANSCRIPT, unsupportedPage("pi")],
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
    expect(screen.queryByText("vibest cannot read pi transcripts yet")).toBeNull()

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
        TRANSCRIPT,
        transcriptPage(
          [
            say("m1", "user", text("Open the docs")),
            say(
              "m2",
              "assistant",
              { type: "data-vibest-notice", data: { kind: "unsupported", text: "BROWSER_ACTION is not shown yet" } },
              text("Opened the docs."),
            ),
          ],
          { after: "a1" },
        ),
      ],
    ])

    expect(await screen.findByText("Opened the docs.")).toBeDefined()
    expect(screen.getByText("BROWSER_ACTION is not shown yet")).toBeDefined()
    expect(screen.getByText("Open the docs")).toBeDefined()
    expect(screen.queryByText("Latest reply")).toBeNull()
  })

  it("shows what each turn changed, down to the lines of one file", async () => {
    const turns = `GET /api/experimental/session/${RUNNER}/execution`
    const turn = { allocatedAt: 1, endedAt: 2, outcome: "completed", failure: null }

    await open([
      [
        turns,
        {
          data: [
            {
              ...turn,
              executionId: 3,
              summary: "Looked around",
              changes: { fileCount: 0, additions: 0, deletions: 0 },
            },
            { ...turn, executionId: 2, summary: "Fixed it", changes: { fileCount: 1, additions: 1, deletions: 1 } },
            { ...turn, executionId: 1, summary: "Not saved", changes: null },
          ],
          cursor: {},
        },
      ],
      [
        `${turns}/2/diff`,
        {
          data: [
            {
              file: "src/replay.ts",
              status: "modified",
              additions: 1,
              deletions: 1,
              patch: "diff --git a/src/replay.ts b/src/replay.ts\n@@ -1 +1 @@\n-old line\n+new line\n",
            },
          ],
          cursor: {},
        },
      ],
    ])

    await userEvent.click(await screen.findByText("Changes by turn"))
    expect(screen.queryByText("Looked around")).toBeNull()
    expect(screen.queryByText("Not saved")).toBeNull()

    await userEvent.click(await screen.findByText("Fixed it"))
    await userEvent.click(await screen.findByText("src/replay.ts"))
    expect((await screen.findByText("+new line")).dataset.kind).toBe("+")
    expect(screen.getByText("-old line").dataset.kind).toBe("-")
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
