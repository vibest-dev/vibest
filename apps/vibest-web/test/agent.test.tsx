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
  chatChanged,
  queueChanged,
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
import { mount, NO_CONTENT } from "./harness.tsx"

const TRANSCRIPT = `GET /api/experimental/session/${RUNNER}/transcript`

const LIVE = `${TRANSCRIPT}/live`

const SEND = `POST /api/session/${RUNNER}/send`

const QUEUE = `GET /api/experimental/session/${RUNNER}/queue`

const TAKE_BACK = `DELETE /api/experimental/session/${RUNNER}/queue`

const REQUESTS = `GET /api/experimental/session/${RUNNER}/request`

const CHAT = `GET /api/experimental/session/${RUNNER}/chat`

const CONTROL = `POST /api/experimental/session/${RUNNER}/chat`

const ANSWER = `POST /api/experimental/session/${RUNNER}/request`

const last = transcriptPage(
  [
    say("m3", "user", text("Rebase onto main")),
    say(
      "m4",
      "assistant",
      thought("r1"),
      tool("t1", "read", "src/live.ts"),
      edited("e1", "src/live.ts", 3, 1),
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
  map.set(QUEUE, { data: [], cursor: {} })
  map.set(REQUESTS, { data: [], cursor: {} })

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

  it("shows what the agent writes until the conversation has it", async () => {
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined

    const follow = () =>
      new Response(new ReadableStream<Uint8Array>({ start: (controller) => void (stream = controller) }), {
        headers: { "content-type": "text/event-stream" },
      })

    const write = (...parts: ReadonlyArray<{ readonly type: "text" | "reasoning"; readonly text: string }>) =>
      stream!.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ parts })}\n\n`))

    const app = await open([
      [LIVE, follow],
      [
        `${TRANSCRIPT}?after=a1`,
        transcriptPage([say("m5", "assistant", text("All **tests** pass now."))], { after: "a2" }),
      ],
    ])

    await screen.findByText("Rebase onto main")
    await waitFor(() => {
      write({ type: "reasoning", text: "Check the branch" })
      expect(screen.getByText("Thinking…")).toBeDefined()
    })
    write({ type: "reasoning", text: "Check the branch" }, { type: "text", text: "All **tests**" })
    expect((await screen.findByText("tests")).tagName).toBe("STRONG")
    expect(screen.queryByText("Thinking…")).toBeNull()

    write()
    await screen.findByText(/pass now/)
    await waitFor(() => expect(screen.getAllByText("tests")).toHaveLength(1))
    expect(transcriptReads(app)).toEqual(["", "?after=a1"])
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

  it("shows an edit as one row that opens its diff, a task list, and who sent a message of another sender", async () => {
    const app = await open([
      [
        TRANSCRIPT,
        transcriptPage(
          [
            {
              ...say("m1", "user", text("The checks are green")),
              metadata: { harness: "pi", messageId: 4, sender: { type: "vibest" } },
            },
            say("m2", "assistant", tool("e1", "edit", "src/live.ts"), edited("e1", "src/live.ts", 3, 1), {
              type: "data-vibest-todos",
              data: { toolCallId: "e1", items: [{ text: "Run the tests", status: "in_progress" }] },
            }),
          ],
          { after: "a1" },
        ),
      ],
      [`${TRANSCRIPT}?part=e1`, { part: tool("e1", "edit", "src/live.ts", "@@ -1 +1 @@") }],
    ])

    await screen.findByText("Message from Vibest")
    expect(screen.getByText("Run the tests")).toBeDefined()
    await userEvent.click(screen.getByRole("button", { name: /src\/live.ts/ }))
    await screen.findByText("@@ -1 +1 @@")
    expect(transcriptReads(app)).toEqual(["", "?part=e1"])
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

  it("sends attached files with the text", async () => {
    const app = await open()

    await screen.findByText("Rebase onto main")
    await userEvent.upload(screen.getByLabelText("Files"), new File(["abc"], "shot.png"))
    await screen.findByText("shot.png")
    await userEvent.type(screen.getByLabelText("Message"), "What is wrong here?")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))

    await waitFor(() => expect(app.calls.filter((c) => c.route === SEND)).toHaveLength(1))
    expect(app.calls.find((c) => c.route === SEND)!.body).toEqual({
      text: "What is wrong here?",
      delivery: "queue",
      files: [{ name: "shot.png", content: "YWJj" }],
    })
    expect(screen.queryByText("shot.png")).toBeNull()
  })

  it("shows what waits for the agent, takes a message back into the composer and sends one now", async () => {
    const files = [{ name: "shot.png", content: "YWJj" }]

    const app = await open([
      [
        QUEUE,
        {
          data: [
            { messageId: 7, text: "Then push", files: ["shot.png"], delivery: "queue" },
            { messageId: 8, text: "And tag it", files: [], delivery: "queue" },
            {
              messageId: 9,
              sender: { type: "plugin", plugin: "reminder" },
              text: "The build finished",
              files: [],
              delivery: "queue",
            },
          ],
          cursor: {},
        },
      ],
      [`${TAKE_BACK}/7`, { text: "Then push", files }],
      [`${TAKE_BACK}/8`, { text: "And tag it", files: [] }],
    ])

    const waiting = (value: string | RegExp) =>
      within(screen.getByText(value).closest<HTMLElement>("[data-slot=chat-turn]")!)

    await screen.findByText("The build finished")
    expect(waiting("The build finished").queryByRole("button")).toBeNull()

    await userEvent.click(waiting(/Then push/).getByRole("button", { name: "Edit" }))
    await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("Message").value).toBe("Then push"))
    expect(screen.getByRole("button", { name: "Remove shot.png" })).toBeDefined()

    await userEvent.click(waiting("And tag it").getByRole("button", { name: "Send now" }))
    await waitFor(() => expect(app.calls.filter((c) => c.route === SEND)).toHaveLength(1))
    expect(app.calls.find((c) => c.route === SEND)!.body).toEqual({ text: "And tag it", delivery: "steer" })
    expect(screen.getByLabelText<HTMLTextAreaElement>("Message").value).toBe("Then push")
  })

  it("answers a permission with one of the harness's options, and a question with a choice or the person's words", async () => {
    const app = await open([
      [
        REQUESTS,
        {
          data: [
            {
              requestId: "req_1",
              asked: {
                type: "permission",
                toolName: "Bash",
                kind: "command",
                title: "npm test",
                detail: "npm test",
                facts: ["Runs outside the sandbox"],
                options: [
                  { optionId: "allow", label: "Yes", effect: "allow" },
                  { optionId: "deny", label: "No", effect: "deny" },
                ],
              },
            },
            {
              requestId: "req_2",
              asked: {
                type: "question",
                questions: [
                  { question: "Which color?", options: [{ label: "Red" }, { label: "Blue" }], multiple: false },
                  { question: "Which size?", options: [{ label: "S" }], multiple: false },
                ],
              },
            },
          ],
          cursor: {},
        },
      ],
      [`${ANSWER}/req_1`, NO_CONTENT],
      [`${ANSWER}/req_2`, NO_CONTENT],
    ])

    const answered = () => app.calls.filter((c) => c.route.startsWith(ANSWER)).map((c) => c.body)

    await screen.findByText("Runs outside the sandbox")
    await userEvent.type(screen.getByLabelText("What to do instead"), "Use bun")
    await userEvent.click(screen.getByRole("button", { name: "No" }))
    await waitFor(() => expect(answered()).toEqual([{ type: "option", optionId: "deny", text: "Use bun" }]))

    await userEvent.click(screen.getByRole("button", { name: "Red" }))
    await userEvent.click(screen.getByRole("button", { name: "Blue" }))
    await userEvent.type(screen.getByLabelText("Your own answer: Which size?"), "XL")
    await userEvent.click(screen.getByRole("button", { name: "Answer" }))
    await waitFor(() => expect(answered()[1]).toEqual({ type: "choices", choices: [["Blue"], ["XL"]] }))
  })

  it("shows a plan with the permissions it asks for along with it", async () => {
    const asked = {
      type: "plan",
      plan: "Run the tests first",
      facts: ["Also asks to allow Bash: run any test command"],
      options: [{ optionId: "allow", label: "Yes", effect: "allow" }],
    }

    await open([[REQUESTS, { data: [{ requestId: "req_1", asked }], cursor: {} }]])

    await screen.findByText("Run the tests first")
    screen.getByText("Also asks to allow Bash: run any test command")
  })

  const chat = {
    model: { provider: null, model: "opus" },
    effort: "high",
    efforts: ["low", "high"],
    context: { tokens: 42_000, window: 200_000 },
    commands: [
      { name: "compact", description: "Compact the conversation" },
      { name: "review", description: "Review the changes" },
    ],
    terminalCommands: ["login"],
    changes: "default",
    controls: [],
  }

  const models = {
    data: [
      { modelId: "opus", name: "Opus", default: true },
      { modelId: "sonnet", name: "Sonnet", default: false },
    ],
    cursor: {},
  }

  const compact = {
    controlId: "ctl_1",
    control: { type: "command", name: "compact", args: "keep the plan" },
    text: null,
  }

  const chatting = async (more: Answers = []) => {
    const map = answers([
      [CHAT, chat],
      ["GET /api/harness/pi/model", models],
      [CONTROL, { ...compact, status: "waiting" }],
      ...more,
    ])

    const app = await open([], undefined, map)
    await screen.findByText("21% of context used")

    return {
      app,
      map,
      field: screen.getByLabelText<HTMLTextAreaElement>("Message"),
      send: () => userEvent.click(screen.getByRole("button", { name: "Send" })),
      changed: () => app.calls.filter((c) => c.route === CONTROL).map((c) => c.body),
      sent: () => app.calls.filter((c) => c.route === SEND).map((c) => c.body),
    }
  }

  it("changes the model, says that it becomes the default too, and runs a typed command instead of sending it", async () => {
    const { field, send, changed, sent } = await chatting()

    await waitFor(() => expect(screen.getByRole("button", { name: "Model" }).textContent).toBe("Opus"))
    await userEvent.click(screen.getByRole("button", { name: "Model" }))
    await screen.findByText("Also becomes your default for new pi sessions")
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Sonnet" }))
    await waitFor(() => expect(changed()).toEqual([{ type: "model", provider: null, model: "sonnet" }]))

    await userEvent.type(field, "/compact keep the plan")
    await send()
    await waitFor(() => expect(changed()[1]).toEqual(compact.control))
    expect(sent()).toEqual([])
  })

  it("shows that a command waits, and gives the text back with the reason when it fails", async () => {
    const { app, map, field, send, changed } = await chatting()

    await userEvent.type(field, "/compact keep the plan")
    await send()
    await waitFor(() => expect(changed()).toHaveLength(1))
    expect(field.value).toBe("")

    map.set(CHAT, { ...chat, controls: [{ ...compact, status: "waiting" }] })
    app.push(chatChanged(2, RUNNER))
    await screen.findByText("/compact keep the plan: waiting for the agent")

    map.set(CHAT, { ...chat, controls: [{ ...compact, status: "failed", text: "Nothing to compact" }] })
    app.push(chatChanged(3, RUNNER))
    await screen.findByText("/compact keep the plan failed: Nothing to compact")
    await waitFor(() => expect(field.value).toBe("/compact keep the plan"))
  })

  it("keeps the draft when a command is chosen, and sends none that the chat cannot do", async () => {
    const { field, send, changed, sent } = await chatting([
      [QUEUE, { data: [{ messageId: 7, text: "", files: ["shot.png"], delivery: "queue" }], cursor: {} }],
      [`${TAKE_BACK}/7`, { text: "", files: [{ name: "shot.png", content: "AAAA" }] }],
    ])

    await userEvent.type(field, "the last commit")
    await userEvent.click(screen.getByRole("button", { name: "Commands" }))
    await userEvent.click(await screen.findByRole("menuitem", { name: /review/ }))
    expect(field.value).toBe("/review the last commit")

    await userEvent.click(screen.getByRole("button", { name: "Edit" }))
    await screen.findByRole("button", { name: "Remove shot.png" })
    await send()
    await screen.findByText("/review takes no files. Remove them first.")
    await userEvent.click(screen.getByRole("button", { name: "Remove shot.png" }))

    await userEvent.clear(field)
    await userEvent.type(field, "/login")
    await send()
    await screen.findByText("/login works only in the agent's terminal.")
    expect(field.value).toBe("/login")
    expect([changed(), sent()]).toEqual([[], []])

    await userEvent.clear(field)
    await userEvent.type(field, "/usr/bin/env is missing")
    await send()
    await waitFor(() => expect(sent()).toEqual([{ text: "/usr/bin/env is missing", delivery: "queue" }]))
  })

  it("does not show a message sent here again once another client took it back", async () => {
    const map = answers([])
    const app = await open([], undefined, map)

    await screen.findByText("Rebase onto main")
    await userEvent.type(screen.getByLabelText("Message"), "Then push")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await screen.findByText("Sent")

    map.set(QUEUE, { data: [{ messageId: 7, text: "Then push", files: [], delivery: "queue" }], cursor: {} })
    app.push(queueChanged(2, RUNNER))
    await screen.findByText("Waiting")
    expect(screen.queryByText("Sent")).toBeNull()

    map.set(QUEUE, { data: [], cursor: {} })
    app.push(queueChanged(3, RUNNER))
    await waitFor(() => expect(screen.queryByText("Then push")).toBeNull())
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
