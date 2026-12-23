import { assert, describe, it } from "@effect/vitest"

import { type Answer, type HookEvent, host, type Request, SESSION, settle } from "./plugin-host.ts"

describe("Claude plugin chat", () => {
  it("reports what Claude runs with, and runs what the person changes in the chat as Claude's own commands", async () => {
    const h = host()
    const ran: Array<{ readonly command: string; readonly args: string }> = []
    let model = "claude-opus-5-6"

    Object.assign(h.$.session, {
      model: async () => model,
      usage: async () => ({ context: { tokens: 4200, window: 200_000 } }),
    })
    Object.assign(h.$, {
      command: {
        list: async () => [{ name: "compact", description: "Compact the conversation" }],
        run: async (input: { readonly command: string; readonly args: string }) => {
          ran.push(input)

          if (input.command === "model") model = input.args
        },
      },
    })

    const controls = [
      { type: "model", provider: null, model: "claude-sonnet-5-6" },
      { type: "effort", effort: "high" },
      { type: "command", name: "compact", args: "keep the plan" },
    ]

    h.state.answer = (r) =>
      r.url.endsWith("/wait")
        ? { status: 200, body: { ready: false, ...(controls.length > 0 && { control: controls.shift() }) } }
        : { status: 204 }

    await h.start()

    for (let i = 0; i < 4; i++) await h.tick()

    assert.deepStrictEqual(ran, [
      { command: "model", args: "claude-sonnet-5-6" },
      { command: "effort", args: "high" },
      { command: "compact", args: "keep the plan" },
    ])
    const reported = h.requests.filter((r) => r.url.endsWith("/api/hook/claude/chat")).map((r) => r.body)
    assert.deepStrictEqual(reported[0], {
      model: { provider: null, model: "claude-opus-5-6" },
      context: { tokens: 4200, window: 200_000 },
      commands: [{ name: "compact", description: "Compact the conversation" }],
      effort: null,
      efforts: ["low", "medium", "high", "xhigh", "max"],
    })
    assert.deepInclude(reported.at(-1), { model: { provider: null, model: "claude-sonnet-5-6" }, effort: "high" })
  })
})

describe("Claude plugin live text", () => {
  const chunks = [
    { kind: "thinking", index: 0, text: "Look" },
    { kind: "text", index: 1, text: "I " },
    { kind: "text", index: 1, text: "see" },
    { kind: "tool", index: 2, id: "t1", name: "Bash" },
  ]

  const step = async (h: ReturnType<typeof host>, event: HookEvent) => {
    const beneath = Object.assign([...chunks], { result: Promise.resolve("response") })
    const stream = h.hooks["turn.step"]!(h.$, event, () => beneath)

    const passed: Array<unknown> = []
    let next = await stream.next()

    while (!next.done) {
      passed.push(next.value)
      await settle()
      next = await stream.next()
    }

    assert.deepStrictEqual(passed, chunks)
    assert.strictEqual(next.value, "response")
  }

  const refusing = (r: Request): Answer =>
    r.url.endsWith("/guard") ? { status: 200, body: { deny: "no" } } : new Error("not reachable")

  it("what the model writes is reported until the tool call that follows it, and every chunk passes on", async () => {
    const h = host()
    await h.start()
    const live = () => h.requests.filter((r) => r.url.endsWith("/api/hook/claude/live")).map((r) => r.body)

    await step(h, { turnId: "s1", index: 0, agentId: "a1" })
    assert.deepStrictEqual(live(), [], "a subagent's text is not the session's")

    await step(h, { turnId: "t1", index: 0 })
    assert.deepStrictEqual(live(), [{ parts: [{ type: "reasoning", text: "Look" }] }])
    await h.fire(2000)
    assert.deepStrictEqual(live()[1], {
      parts: [
        { type: "reasoning", text: "Look" },
        { type: "text", text: "I see" },
      ],
    })

    h.state.answer = (r) => (r.url.endsWith("/guard") ? { status: 200, body: {} } : { status: 204 })
    await h.preTool({ tool: "Bash", tool_use_id: "t1", command: "ls" })
    await settle()
    assert.deepStrictEqual(live().slice(2), [{ parts: [] }])
  })

  it("text that cannot be reported costs neither the model's answer nor the guard", async () => {
    const h = host()
    await h.start()
    h.state.answer = refusing
    await step(h, { turnId: "t1", index: 0 })
    assert.deepStrictEqual(await h.preTool({ tool: "Bash", tool_use_id: "t1", command: "ls" }), { deny: "no" })
  })

  it("a Claude without the event of the live text still loads the guard", async () => {
    const h = host(SESSION, undefined, "turn.step")
    await h.start()
    h.state.answer = refusing
    assert.isUndefined(h.hooks["turn.step"])
    assert.deepStrictEqual(await h.preTool({ tool: "Bash", command: "ls" }), { deny: "no" })
  })
})
