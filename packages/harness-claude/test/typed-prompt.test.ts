import { assert, describe, it } from "@effect/vitest"

import { batch, host, idleTakes, inbox, ownSubmit, plugin, settle, type Answer, type HookEvent } from "./host.ts"

describe("Claude plugin typed prompts", () => {
  it("a prompt typed over a running turn holds the inbox until its own turn has ended, and is reported when that turn starts", async () => {
    const h = host()
    const takes: Array<Answer> = []
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.prompt("typed now", { kind: "composer" })
    await h.turnStart("typed now", "t1")
    takes.push(batch(4, [{ sender: { type: "vibest" }, text: "later" }], "later"))
    const prompts = () => h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body)
    assert.deepStrictEqual(prompts(), [{ type: "input", text: "typed now" }])
    await h.hooks["prompt.submit"]!(
      h.$,
      { text: "queued over", origin: { kind: "composer" }, turnId: "t1" },
      async (e: HookEvent) => e,
    )
    await h.executionComplete({ reason: "answer", answer: "first", turnId: "t1" })
    await h.tick()
    assert.lengthOf(idleTakes(h), 0, "no take while the typed prompt waits its turn")
    await h.turnStart("queued over", "t2")
    assert.deepStrictEqual(prompts().at(-1), {
      type: "input",
      text: "queued over",
    })
    await h.tick()
    assert.lengthOf(idleTakes(h), 0, "no take while the typed turn runs")
    await h.executionComplete({ reason: "answer", answer: "second", turnId: "t2" })
    await h.tick()
    assert.lengthOf(idleTakes(h), 1)
  })

  it("a prompt typed over a running turn is reported when its turn starts and takes nothing", async () => {
    const h = host()
    h.state.answer = (r) => inbox(r, [])
    await h.start()
    await h.prompt("typed now", { kind: "composer" })
    await h.turnStart("typed now", "t1")
    await h.hooks["prompt.submit"]!(
      h.$,
      { text: "queued over", origin: { kind: "composer" }, turnId: "t1" },
      async (e: HookEvent) => e,
    )
    await h.executionComplete({ reason: "answer", answer: "first", turnId: "t1" })
    await h.turnStart("queued over", "t2")
    await settle()
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [
        { type: "input", text: "typed now" },
        { type: "input", text: "queued over" },
      ],
    )
    assert.isFalse(h.requests.some((r) => (r.body as { wake?: string }).wake !== undefined))
  })

  it("a prompt Claude never starts after the turn it was typed over stops holding the inbox", async () => {
    const h = host()
    const takes: Array<Answer> = []
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.turnStart("first", "t1")
    await h.hooks["prompt.submit"]!(
      h.$,
      { text: "withdrawn", origin: { kind: "composer" }, turnId: "t1" },
      async (e: HookEvent) => e,
    )
    await h.executionComplete({ reason: "answer", answer: "first", turnId: "t1" })
    takes.push(batch(4, [{ sender: { type: "vibest" }, text: "later" }], "later"))
    await h.tick()
    assert.lengthOf(idleTakes(h), 0)
    await h.tick(plugin.QUEUED_START_MS)
    await h.tick()
    assert.lengthOf(idleTakes(h), 1)
  })

  it("a turn's end report that has to be retried still reaches vibestd before the next typed prompt", async () => {
    const h = host()
    let failed = false
    h.state.answer = (r) => {
      if (r.url.endsWith("/execution-end") && !failed) {
        failed = true

        return { status: 503, body: {} }
      }

      return inbox(r, [])
    }

    await h.start()
    await h.prompt("first", { kind: "composer" })
    await h.turnStart("first", "t1")
    await h.executionComplete({ reason: "answer", answer: "first", turnId: "t1" })
    const typed = h.prompt("next", { kind: "composer" })
    await h.tick()
    await h.tick()
    await typed

    const hooks = h.requests
      .filter((r) => r.url.includes("/api/hook/claude/") && !r.url.endsWith("/ready"))
      .map((r) => r.url.split("/").at(-1))

    assert.deepStrictEqual(hooks, ["prompt", "execution-end", "execution-end", "prompt"])
  })

  it("a prompt typed while idle holds the inbox from its submit until its turn starts", async () => {
    const h = host()
    const takes: Array<Answer> = []
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    let release = () => {}
    const started = new Promise<void>((resolve) => (release = resolve))

    const entering = h.hooks["prompt.submit"]!(
      h.$,
      { text: "typed", origin: { kind: "composer" } },
      async (e: HookEvent) => {
        await started

        return e
      },
    )

    takes.push(batch(4, [{ sender: { type: "vibest" }, text: "later" }], "later"))
    await h.tick()
    assert.lengthOf(idleTakes(h), 0, "no take while the typed prompt enters")
    await h.turnStart("typed", "t1")
    release()
    await entering
    await h.tick()
    assert.lengthOf(idleTakes(h), 0, "no take while its turn runs")
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t1" })
    await h.tick()
    assert.lengthOf(idleTakes(h), 1)
  })

  it("a prompt typed while a take is in flight is reported first, and the taken batch waits for its turn's end", async () => {
    const h = host()
    let answerTake = (_a: Answer) => {}
    const held = new Promise<Answer>((resolve) => (answerTake = resolve))
    h.state.answer = (r) => (r.url.endsWith("/take") ? held : inbox(r, [batch(5, [], "unused")]))
    await h.start()
    await h.tick()
    assert.lengthOf(idleTakes(h), 1)
    await h.prompt("TYPED-ASK", { kind: "composer" })
    await h.turnStart("TYPED-ASK", "t1")
    answerTake(batch(5, [{ sender: { type: "vibest" }, text: "BATCH" }], "BATCH"))
    await settle()
    await h.draw()
    assert.deepStrictEqual(h.submitted, [], "no submit while the typed turn runs")
    await h.executionComplete({ reason: "answer", answer: "typed-answer", turnId: "t1" })
    await settle()
    await h.draw()
    assert.deepStrictEqual(h.submitted, ["Message from Vibest\nBATCH"])
    await h.prompt("Message from Vibest\nBATCH", ownSubmit)
    await settle()

    const reports = h.requests.flatMap((r) =>
      r.url.endsWith("/prompt") || r.url.endsWith("/execution-end") ? [r.body] : [],
    )

    assert.deepStrictEqual(reports, [
      { type: "input", text: "TYPED-ASK" },
      {
        type: "execution.end",
        reply: "typed-answer",
      },
      { type: "accepted", messageIds: [5] },
    ])
  })

  it("after an Esc, a prompt typed over the stopped turn holds the inbox and is reported when Claude starts it", async () => {
    const h = host()
    const takes: Array<Answer> = []
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.prompt("first", { kind: "composer" })
    await h.turnStart("first", "t1")
    await h.hooks["prompt.submit"]!(
      h.$,
      { text: "typed over it", origin: { kind: "composer" }, turnId: "t1" },
      async (e: HookEvent) => e,
    )
    takes.push(batch(4, [{ sender: { type: "vibest" }, text: "later" }], "later"))
    await h.executionComplete({ reason: "aborted", answer: "", turnId: "t1" })
    await h.tick()
    assert.lengthOf(idleTakes(h), 0, "no take while the typed prompt waits its turn")
    await h.turnStart("typed over it", "t2")
    assert.deepStrictEqual(h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).at(-1)?.body, {
      type: "input",
      text: "typed over it",
    })
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t2" })
    await h.tick()
    assert.lengthOf(idleTakes(h), 1)
  })

  it("a taken batch that waited for a turn is drawn again although Claude read a prompt typed over that turn inside it", async () => {
    const h = host()
    let answerTake = (_a: Answer) => {}
    const held = new Promise<Answer>((resolve) => (answerTake = resolve))
    h.state.answer = (r) => (r.url.endsWith("/take") ? held : inbox(r, [batch(5, [], "unused")]))
    await h.start()
    await h.tick()
    await h.prompt("TYPED-ASK", { kind: "composer" })
    await h.turnStart("TYPED-ASK", "t1")
    answerTake(batch(5, [{ sender: { type: "vibest" }, text: "BATCH" }], "BATCH"))
    await settle()
    await h.hooks["prompt.submit"]!(
      h.$,
      { text: "read inside the turn", origin: { kind: "composer" }, turnId: "t1" },
      async (e: HookEvent) => e,
    )
    await h.executionComplete({ reason: "answer", answer: "both answered", turnId: "t1" })
    await settle()
    await h.draw()
    assert.deepStrictEqual(h.submitted, [], "no submit while the typed prompt may still start its turn")
    const redraws = h.state.redraws
    await h.tick(plugin.QUEUED_START_MS)
    assert.isAbove(h.state.redraws, redraws)
    await h.draw()
    assert.deepStrictEqual(h.submitted, ["Message from Vibest\nBATCH"])
  })
})
