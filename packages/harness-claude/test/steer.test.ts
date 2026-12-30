import { assert, describe, it } from "@effect/vitest"

import { type Answer, batch, type HookEvent, host, inbox, inTurn, ownSubmit, plugin, settle } from "./host.ts"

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

    const stream = h.hooks["turn.step"]!(h.$, { turnId: "t1", index: 1 }, () =>
      Object.assign([], { result: Promise.resolve("response") }),
    )

    await stream.next()
    await settle()
    assert.deepStrictEqual(h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).at(-1)?.body, {
      type: "accepted",
      messageIds: [8],
    })
  })

  it("a single-line user steer followed by Stop sends its text once without extra context and binds accepted to the next turn", async () => {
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
        "Steer: arrived while you worked.\n\nSwitch to Sunday pickup",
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
    assert.isUndefined(own.context)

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
        "Steer: arrived while you worked.\n\nSwitch to Sunday pickup",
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
        "Steer: arrived while you worked.\n\nSwitch to Sunday pickup",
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
