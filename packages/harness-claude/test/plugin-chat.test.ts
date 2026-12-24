import { assert, describe, it } from "@effect/vitest"
import type { Chat } from "@vibest/schema/chat"

import { type Answer, type HookEvent, host, type Request, SESSION, settle } from "./plugin-host.ts"

describe("Claude plugin chat", () => {
  const chatting = async (run: (command: string, args: string) => Promise<{ readonly text?: string }>) => {
    const h = host()
    const orders: Array<{ readonly controlId: string; readonly control: object }> = []
    let model = "claude-opus-5-6"

    Object.assign(h.$.session, {
      model: async () => model,
      usage: async () => ({ context: { tokens: 4200, window: 200_000 } }),
    })
    Object.assign(h.$, {
      command: {
        list: async () => [
          { name: "compact", description: "Compact the conversation", source: "builtin" },
          { name: "model", description: "Change the model", source: "builtin" },
          { name: "review", description: "Review the change", source: "user" },
        ],
        run: ({ command, args }: { readonly command: string; readonly args: string }) => run(command, args),
      },
    })

    h.state.answer = (r) =>
      r.url.endsWith("/wait")
        ? { status: 200, body: { ready: false, ...(orders.length > 0 && { controls: orders.splice(0) }) } }
        : { status: 204 }

    await h.start()

    const reports = () =>
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/chat")).map((r) => r.body as Chat.Report)

    const reported = () => reports().flatMap((each) => ("outcome" in each ? [] : [each]))

    return {
      h,
      reported,
      switchTo: (next: string) => void (model = next),
      prints: async (text: string, kind = "plugin") => {
        const row = `<local-command-stdout>${text}</local-command-stdout>`
        const message = { type: "user", content: [{ type: "text", text: row }] }
        const append = { door: "command", origin: { kind }, message }
        await h.hooks["session.append"]!(h.$, append, async (e: HookEvent) => e)
      },
      ask: async (...given: ReadonlyArray<object>) => {
        orders.push(...given.map((control, i) => ({ controlId: `c${i + 1}`, control })))
        await h.tick()

        for (let i = 0; i < given.length; i++) await h.draw()
      },
      outcomes: () => reports().flatMap((each) => ("outcome" in each ? [each.outcome] : [])),
    }
  }

  it("reports what Claude runs with, and tells the commands that only work in the terminal apart", async () => {
    const { reported } = await chatting(async () => ({}))
    assert.deepStrictEqual(reported(), [
      {
        model: { provider: null, model: "claude-opus-5-6" },
        context: { tokens: 4200, window: 200_000 },
        commands: [
          { name: "compact", description: "Compact the conversation" },
          { name: "review", description: "Review the change" },
        ],
        terminalCommands: ["model"],
        effort: null,
        efforts: null,
      },
    ])
  })

  it("does what the person changes in the chat with Claude's own commands, and reports how each one ended", async () => {
    const ran: Array<string> = []

    const { ask, outcomes, reported, switchTo } = await chatting(async (command, args) => {
      ran.push(`/${command} ${args}`)

      if (args === "gone") throw new Error("no such command")

      if (command === "compact") return { text: "Compacted" }

      if (args === "claude-sonnet-5-6") switchTo(args)

      if (command === "model") return { text: args === "nope" ? "Model **nope** not found" : `Set model to ${args}` }

      return {
        text:
          args === "high"
            ? "Set effort level to \u001b[1mhigh\u001b[22m (saved as your default for new sessions)"
            : "Not applied: CLAUDE_CODE_EFFORT_LEVEL=high overrides effort this session",
      }
    })

    await ask(
      { type: "model", provider: null, model: "claude-sonnet-5-6" },
      { type: "effort", effort: "high" },
      { type: "command", name: "compact", args: "keep the plan" },
      { type: "model", provider: null, model: "nope" },
      { type: "effort", effort: "low" },
      { type: "command", name: "review", args: "gone" },
    )

    assert.deepStrictEqual(ran, [
      "/model claude-sonnet-5-6",
      "/effort high",
      "/compact keep the plan",
      "/model nope",
      "/effort low",
      "/review gone",
    ])
    assert.deepStrictEqual(outcomes(), [
      { controlId: "c1", status: "done", text: null },
      { controlId: "c2", status: "done", text: null },
      { controlId: "c3", status: "done", text: "Compacted" },
      { controlId: "c4", status: "failed", text: "Model nope not found" },
      {
        controlId: "c5",
        status: "failed",
        text: "Not applied: CLAUDE_CODE_EFFORT_LEVEL=high overrides effort this session",
      },
      { controlId: "c6", status: "failed", text: "no such command" },
    ])
    assert.deepInclude(reported().at(-1), { model: { provider: null, model: "claude-sonnet-5-6" }, effort: "high" })
  })

  it("a change Claude answers only in the conversation ends with that answer", async () => {
    const said = ["Set effort level to low", "Model switch was blocked by a hook: not here"]

    const { ask, outcomes, prints } = await chatting(async () => {
      await prints(said.shift()!)

      return {}
    })

    await ask({ type: "effort", effort: "low" }, { type: "model", provider: null, model: "x" })
    assert.deepStrictEqual(outcomes(), [
      { controlId: "c1", status: "done", text: null },
      { controlId: "c2", status: "failed", text: "Model switch was blocked by a hook: not here" },
    ])
  })

  it("a model is changed only when Claude says so of the one that was picked", async () => {
    const { h, ask, outcomes, prints } = await chatting(async () => ({}))

    const switched = (requested_model: string) =>
      h.hooks["classic.PostModelSwitch"]!(h.$, { requested_model }, async (e: HookEvent) => e)

    await ask({ type: "model", provider: null, model: "haiku" })
    await switched("sonnet")
    await prints("Set model to Sonnet 5.5", "composer")
    await prints("Set effort level to low")
    await h.tick()

    await ask({ type: "model", provider: null, model: "haiku" })
    await switched("haiku")
    await h.tick()
    assert.deepStrictEqual(outcomes(), [
      { controlId: "c1", status: "failed", text: "Claude did not change it" },
      { controlId: "c1", status: "done", text: null },
    ])
  })

  it("how a change ended is told also when Claude does not say what it runs with", async () => {
    const { h, ask, outcomes } = await chatting(async () => ({ text: "Set effort level to low" }))

    Object.assign(h.$.session, { usage: () => Promise.reject(new Error("not now")) })
    await ask({ type: "effort", effort: "low" })
    assert.deepStrictEqual(outcomes(), [{ controlId: "c1", status: "done", text: null }])
  })

  it("what Claude runs with reaches vibest in the order it changed", async () => {
    const { h, prints, reported } = await chatting(async () => ({}))
    let go = () => {}

    Object.assign(h.$.session, { cwd: () => new Promise((resolve) => (go = () => resolve("/work"))) })
    await h.hooks["command.run"]!(h.$, { command: "effort", args: "low" }, async () => ({}))
    await settle()
    Object.assign(h.$.session, { cwd: async () => "/work" })
    await prints("Set effort level to low", "composer")
    await settle()
    go()
    await settle()
    assert.deepStrictEqual(
      reported().map(({ effort }) => effort),
      [null, null, "low"],
    )
  })

  it("a command that starts a turn is done when the turn starts, and counts as the person's prompt", async () => {
    const { h, ask, outcomes } = await chatting(() => new Promise(() => {}))
    await ask({ type: "command", name: "review", args: "" })
    assert.deepStrictEqual(outcomes(), [])

    const submitted = { text: "/review", origin: { kind: "plugin", name: "vibest" }, command: "review" }
    await h.hooks["prompt.submit"]!(h.$, submitted, async (e: HookEvent) => e)
    await settle()
    assert.deepStrictEqual(outcomes(), [{ controlId: "c1", status: "done", text: null }])
    assert.isTrue(h.requests.some((r) => r.url.endsWith("/prompt") && (r.body as { text?: string }).text === "/review"))
  })

  it("answers Claude's question about a new model only for the model the person picked in the chat", async () => {
    let done = () => {}
    const { h, ask } = await chatting(() => new Promise((resolve) => (done = () => resolve({}))))

    const asked = (requested_model: string, own: HookEvent = {}) =>
      h.hooks["classic.PreModelSwitch"]!(h.$, { requested_model }, async () => own)

    assert.deepStrictEqual(await asked("haiku"), {}, "a change in the terminal")
    await ask({ type: "model", provider: null, model: "haiku" })
    assert.deepStrictEqual(await asked("haiku"), { permissionDecision: "allow" })
    assert.deepStrictEqual(await asked("sonnet"), {}, "another change while this one runs")
    assert.deepStrictEqual(await asked("haiku", { permissionDecision: "deny" }), { permissionDecision: "deny" })
    assert.deepStrictEqual(await asked("haiku", { block: "no" }), { block: "no" })
    done()
    await settle()
    assert.deepStrictEqual(await asked("haiku"), {}, "the command has returned")
  })

  it("a change in the terminal is reported without a turn, and an effort that is not known is not shown", async () => {
    const { h, prints, reported, switchTo } = await chatting(async () => ({}))

    const effort = async (text?: string) => {
      await h.hooks["command.run"]!(h.$, { command: "effort", args: "" }, async () => ({ text }))
      await settle()

      return reported().at(-1)!.effort
    }

    assert.strictEqual(await effort("Set effort level to max"), "max")
    assert.strictEqual(await effort("Couldn't set effort level: no"), "max")
    assert.isNull(await effort())
    await effort("Set effort level to low")

    await prints("Set effort level to \u001b[1mmedium\u001b[22m", "composer")
    await settle()
    assert.strictEqual(reported().at(-1)!.effort, "medium", "Claude says it only in the conversation")

    switchTo("claude-haiku-5-5")
    await h.hooks["classic.PostModelSwitch"]!(h.$, {}, async (e: HookEvent) => e)
    await settle()
    assert.deepInclude(reported().at(-1), { model: { provider: null, model: "claude-haiku-5-5" }, effort: null })

    const before = reported().length
    await h.hooks["session.measure"]!(h.$, { changed: ["cost"] }, async (e: HookEvent) => e)
    await h.hooks["session.measure"]!(h.$, { changed: ["context"] }, async (e: HookEvent) => e)
    await settle()
    assert.strictEqual(reported().length, before + 1)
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
