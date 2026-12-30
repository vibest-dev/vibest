import { assert, describe, it } from "@effect/vitest"
import type { Taken } from "@vibest/schema/session"

import { STEER_HEADER } from "../src/delivery.ts"
import { type Answer, batch, type HookEvent, host, inbox, inTurn, ownSubmit, plugin, settle } from "./host.ts"

const batchOf = (messageIds: ReadonlyArray<number>, detail: (typeof Taken.Encoded)["detail"], content: string) => ({
  status: 200,
  body: { messageIds, content, detail },
})

const runStep = async (h: ReturnType<typeof host>, turnId: string, index = 1) => {
  const stream = h.hooks["turn.step"]!(h.$, { turnId, index }, () =>
    Object.assign([], { result: Promise.resolve("response") }),
  )

  await stream.next()
  await settle()
}

describe("Claude plugin steering", () => {
  it("while a turn runs it takes steers with turn: true and submits them at once with wait: false; its own submit gets the full text and reports it accepted once the turn steps", async () => {
    const h = host()
    const steers: Array<Answer> = []
    h.state.answer = (r) => inbox(r, [], steers)
    await h.start()
    await h.prompt("working", { kind: "composer" })
    await h.turnStart("working", "t1")
    steers.push(batch(8, [{ sender: { type: "vibest" }, text: "steer" }], "Steer: full"))
    await h.tick()
    assert.isTrue(h.requests.some((r) => r.url.endsWith("/take") && inTurn(r)))
    await h.draw()
    assert.deepStrictEqual(h.submitted, ["Message from Vibest\nsteer"])
    assert.deepStrictEqual(h.waits, [false])

    const own = (await h.hooks["prompt.submit"]!(
      h.$,
      { text: "Message from Vibest\nsteer", origin: ownSubmit, turnId: "t1" },
      async (e: HookEvent) => e,
    )) as { context: string[] }

    await settle()
    assert.deepStrictEqual(own.context, ["Steer: full"])
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [{ type: "input", text: "working" }],
    )

    await runStep(h, "t1")
    assert.deepStrictEqual(h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).at(-1)?.body, {
      type: "accepted",
      messageIds: [8],
    })
  })

  it("one short user steer keeps the steer line without repeating the words, both without Stop and with Stop", async () => {
    const h = host()
    const steers: Array<Answer> = []
    h.state.answer = (r) =>
      r.url.endsWith("/api/hook/claude/prompt") && (r.body as { type?: string }).type === "input"
        ? { status: 200, body: { executionId: 8 } }
        : inbox(r, [], steers)
    await h.start()
    await h.prompt("Wait a while", { kind: "composer" })
    await h.turnStart("Wait a while", "t8")
    steers.push(
      batch(
        10,
        [{ sender: { type: "user" }, text: "Switch to Sunday pickup" }],
        `${STEER_HEADER}\n\nSwitch to Sunday pickup`,
      ),
    )
    await h.tick()
    await h.draw()
    assert.deepStrictEqual(h.submitted, ["Message from User\nSwitch to Sunday pickup"])
    assert.deepStrictEqual(h.waits, [false])

    const own = (await h.hooks["prompt.submit"]!(
      h.$,
      { text: "Message from User\nSwitch to Sunday pickup", origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )) as { context?: string[] }

    await settle()
    assert.deepStrictEqual(own.context, [STEER_HEADER])

    await h.executionComplete({ reason: "aborted", answer: "", turnId: "t8" })
    await h.turnStart("Message from User\nSwitch to Sunday pickup", "t9")
    await h.executionComplete({ reason: "answer", answer: 'Understood: "Switch to Sunday pickup"', turnId: "t9" })
    await settle()

    assert.deepStrictEqual(
      h.requests
        .filter((r) => r.url.endsWith("/api/hook/claude/prompt") || r.url.endsWith("/api/hook/claude/execution-end"))
        .map((r) => r.body),
      [
        { type: "input", text: "Wait a while" },
        { type: "execution.end", reply: "", interrupted: true, executionId: 8 },
        { type: "accepted", messageIds: [10] },
        { type: "execution.end", reply: 'Understood: "Switch to Sunday pickup"', executionId: 10 },
      ],
    )
  })

  it("one short user steer without Stop keeps the steer line and reports accepted on the next turn.step", async () => {
    const h = host()
    const steers: Array<Answer> = []
    h.state.answer = (r) =>
      r.url.endsWith("/api/hook/claude/prompt") && (r.body as { type?: string }).type === "input"
        ? { status: 200, body: { executionId: 8 } }
        : inbox(r, [], steers)
    await h.start()
    await h.prompt("Wait a while", { kind: "composer" })
    await h.turnStart("Wait a while", "t8")
    steers.push(
      batch(
        10,
        [{ sender: { type: "user" }, text: "Switch to Sunday pickup" }],
        `${STEER_HEADER}\n\nSwitch to Sunday pickup`,
      ),
    )
    await h.tick()
    await h.draw()

    const own = (await h.hooks["prompt.submit"]!(
      h.$,
      { text: "Message from User\nSwitch to Sunday pickup", origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )) as { context?: string[] }

    await settle()
    assert.deepStrictEqual(own.context, [STEER_HEADER])

    await runStep(h, "t8")
    await h.executionComplete({ reason: "answer", answer: "Done", turnId: "t8" })
    await settle()

    assert.deepStrictEqual(
      h.requests
        .filter((r) => r.url.endsWith("/api/hook/claude/prompt") || r.url.endsWith("/api/hook/claude/execution-end"))
        .map((r) => r.body),
      [
        { type: "input", text: "Wait a while" },
        { type: "accepted", messageIds: [10] },
        { type: "execution.end", reply: "Done", executionId: 10 },
      ],
    )
  })

  it("two short user steers waiting together keep only the steer line in context and bind both ids without repeating either message, with and without Stop", async () => {
    const submittedText = "Message from User\nSwitch to Sunday pickup\n\nMessage from User\nKeep the blue pots"

    const twoSteers = () =>
      batchOf(
        [10, 11],
        [
          { sender: { type: "user" }, text: "Switch to Sunday pickup" },
          { sender: { type: "user" }, text: "Keep the blue pots" },
        ],
        `${STEER_HEADER}\n\nSwitch to Sunday pickup\n\nKeep the blue pots`,
      )

    const withStop = host()
    const stopSteers: Array<Answer> = []
    withStop.state.answer = (r) =>
      r.url.endsWith("/api/hook/claude/prompt") && (r.body as { type?: string }).type === "input"
        ? { status: 200, body: { executionId: 8 } }
        : inbox(r, [], stopSteers)
    await withStop.start()
    await withStop.prompt("Wait a while", { kind: "composer" })
    await withStop.turnStart("Wait a while", "t8")
    stopSteers.push(twoSteers())
    await withStop.tick()
    await withStop.draw()
    assert.deepStrictEqual(withStop.submitted, [submittedText])

    const stopOwn = (await withStop.hooks["prompt.submit"]!(
      withStop.$,
      { text: submittedText, origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )) as { context?: string[] }

    await settle()
    assert.deepStrictEqual(stopOwn.context, [STEER_HEADER])
    await withStop.executionComplete({ reason: "aborted", answer: "", turnId: "t8" })
    await withStop.turnStart(submittedText, "t9")
    await withStop.executionComplete({ reason: "answer", answer: "Noted both", turnId: "t9" })
    await settle()

    assert.deepStrictEqual(
      withStop.requests
        .filter((r) => r.url.endsWith("/api/hook/claude/prompt") || r.url.endsWith("/api/hook/claude/execution-end"))
        .map((r) => r.body),
      [
        { type: "input", text: "Wait a while" },
        { type: "execution.end", reply: "", interrupted: true, executionId: 8 },
        { type: "accepted", messageIds: [10, 11] },
        { type: "execution.end", reply: "Noted both", executionId: 10 },
      ],
    )

    const withoutStop = host()
    const stepSteers: Array<Answer> = []
    withoutStop.state.answer = (r) =>
      r.url.endsWith("/api/hook/claude/prompt") && (r.body as { type?: string }).type === "input"
        ? { status: 200, body: { executionId: 8 } }
        : inbox(r, [], stepSteers)
    await withoutStop.start()
    await withoutStop.prompt("Wait a while", { kind: "composer" })
    await withoutStop.turnStart("Wait a while", "t8")
    stepSteers.push(twoSteers())
    await withoutStop.tick()
    await withoutStop.draw()

    const stepOwn = (await withoutStop.hooks["prompt.submit"]!(
      withoutStop.$,
      { text: submittedText, origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )) as { context?: string[] }

    await settle()
    assert.deepStrictEqual(stepOwn.context, [STEER_HEADER])
    await runStep(withoutStop, "t8")
    await withoutStop.executionComplete({ reason: "answer", answer: "Noted both", turnId: "t8" })
    await settle()

    assert.deepStrictEqual(
      withoutStop.requests
        .filter((r) => r.url.endsWith("/api/hook/claude/prompt") || r.url.endsWith("/api/hook/claude/execution-end"))
        .map((r) => r.body),
      [
        { type: "input", text: "Wait a while" },
        { type: "accepted", messageIds: [10, 11] },
        { type: "execution.end", reply: "Noted both", executionId: 10 },
      ],
    )
  })

  it("decides per message what context lacks: omits short user words while keeping the steer line, multiline user text, and full agent envelopes", async () => {
    const h = host()
    const steers: Array<Answer> = []
    h.state.answer = (r) => inbox(r, [], steers)
    await h.start()
    await h.prompt("Wait a while", { kind: "composer" })
    await h.turnStart("Wait a while", "t8")

    const agentEnvelope =
      "<vibest-agent-message>\n<session-id>ses_6b8b00e4111141118111111111</session-id>\n<message>\nStock checked.\n</message>\n</vibest-agent-message>"

    const multiline = "First line\nSecond line"

    steers.push(
      batchOf(
        [10, 11, 12],
        [
          { sender: { type: "user" }, text: "Switch to Sunday pickup" },
          {
            sender: {
              type: "session",
              environmentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              sessionId: "ses_6b8b00e4111141118111111111",
              agent: "worker",
              title: "Stock",
            },
            text: "Stock checked.",
          },
          { sender: { type: "user" }, text: multiline },
        ],
        `${STEER_HEADER}\n\nSwitch to Sunday pickup\n\n${agentEnvelope}\n\n${multiline}`,
      ),
    )
    await h.tick()
    await h.draw()

    const submittedText = h.submitted[0]!

    const own = (await h.hooks["prompt.submit"]!(
      h.$,
      { text: submittedText, origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )) as { context?: string[] }

    await settle()
    assert.deepStrictEqual(own.context, [`${STEER_HEADER}\n\n${agentEnvelope}\n\n${multiline}`])
  })

  it("two separate steers submitted while a command runs each keep their own batch until prompt.submit runs", async () => {
    const h = host()
    const steers: Array<Answer> = []
    h.state.answer = (r) => inbox(r, [], steers)
    await h.start()
    await h.prompt("Wait a while", { kind: "composer" })
    await h.turnStart("Wait a while", "t8")

    steers.push(
      batch(10, [{ sender: { type: "user" }, text: "First steer" }], `${STEER_HEADER}\n\nFirst steer`),
      batch(11, [{ sender: { type: "user" }, text: "Second steer" }], `${STEER_HEADER}\n\nSecond steer`),
    )
    await h.tick()
    await h.draw()
    await h.tick()
    await h.draw()
    assert.deepStrictEqual(h.submitted, ["Message from User\nFirst steer", "Message from User\nSecond steer"])

    const first = (await h.hooks["prompt.submit"]!(
      h.$,
      { text: "Message from User\nFirst steer", origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )) as { context?: string[] }

    const second = (await h.hooks["prompt.submit"]!(
      h.$,
      { text: "Message from User\nSecond steer", origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )) as { context?: string[] }

    assert.deepStrictEqual(first.context, [STEER_HEADER])
    assert.deepStrictEqual(second.context, [STEER_HEADER])

    await runStep(h, "t8")
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [
        { type: "input", text: "Wait a while" },
        { type: "accepted", messageIds: [10] },
        { type: "accepted", messageIds: [11] },
      ],
    )
  })

  it("a steer Claude drops after the interrupted turn ends is returned to vibestd", async () => {
    const h = host()
    const steers: Array<Answer> = []
    h.state.answer = (r) => inbox(r, [], steers)
    await h.start()
    await h.prompt("Wait a while", { kind: "composer" })
    await h.turnStart("Wait a while", "t8")
    steers.push(
      batch(
        10,
        [{ sender: { type: "user" }, text: "Switch to Sunday pickup" }],
        `${STEER_HEADER}\n\nSwitch to Sunday pickup`,
      ),
    )
    await h.tick()
    await h.draw()
    await h.hooks["prompt.submit"]!(
      h.$,
      { text: "Message from User\nSwitch to Sunday pickup", origin: ownSubmit, turnId: "t8" },
      async (e: HookEvent) => e,
    )
    await h.executionComplete({ reason: "aborted", answer: "", turnId: "t8" })
    await h.fire(plugin.QUEUED_START_MS)

    assert.deepStrictEqual(h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).at(-1)?.body, {
      type: "accepted",
      messageIds: [10],
      refused: true,
      draft: true,
    })
  })

  it("when Claude dequeues a steer at Stop with no turnId concurrently with turn.complete, execution.end still runs before accepted and no own turn opens", async () => {
    const h = host()
    const steers: Array<Answer> = []
    h.state.answer = (r) =>
      r.url.endsWith("/api/hook/claude/prompt") && (r.body as { type?: string }).type === "input"
        ? { status: 200, body: { executionId: 8 } }
        : inbox(r, [], steers)
    await h.start()
    await h.prompt("Wait a while", { kind: "composer" })
    await h.turnStart("Wait a while", "t8")
    steers.push(
      batch(
        10,
        [{ sender: { type: "user" }, text: "Switch to Sunday pickup" }],
        `${STEER_HEADER}\n\nSwitch to Sunday pickup`,
      ),
    )
    await h.tick()
    await h.draw()

    const ending = h.executionComplete({ reason: "aborted", answer: "", turnId: "t8" })

    const submitting = h.hooks["prompt.submit"]!(
      h.$,
      { text: "Message from User\nSwitch to Sunday pickup", origin: ownSubmit },
      async (e: HookEvent) => e,
    )

    const starting = h.turnStart("Message from User\nSwitch to Sunday pickup", "t9")
    await Promise.all([ending, submitting, starting])
    await h.executionComplete({ reason: "answer", answer: 'Understood: "Switch to Sunday pickup"', turnId: "t9" })
    await settle()

    assert.deepStrictEqual(
      h.requests
        .filter((r) => r.url.endsWith("/api/hook/claude/prompt") || r.url.endsWith("/api/hook/claude/execution-end"))
        .map((r) => r.body),
      [
        { type: "input", text: "Wait a while" },
        { type: "execution.end", reply: "", interrupted: true, executionId: 8 },
        { type: "accepted", messageIds: [10] },
        { type: "execution.end", reply: 'Understood: "Switch to Sunday pickup"', executionId: 10 },
      ],
    )
  })
})
