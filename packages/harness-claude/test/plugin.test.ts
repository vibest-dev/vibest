import { assert, describe, it } from "@effect/vitest"

import {
  accepted,
  batch,
  host,
  idleTakes,
  inbox,
  inTurn,
  ownSubmit,
  plugin,
  SESSION,
  settle,
  WORKER,
  type Answer,
  type HookEvent,
  type Request,
} from "./host.ts"

describe("Claude plugin interrupt", () => {
  const interrupting = (h: ReturnType<typeof host>, typed: Array<number>) => {
    const state = { interrupt: undefined as number | undefined }

    h.state.answer = (r) =>
      accepted(r) ??
      (r.url.endsWith("/wait")
        ? {
            status: 200,
            body:
              state.interrupt === undefined
                ? { ready: false }
                : { ready: false, interruptExecutionId: state.interrupt },
          }
        : r.url.endsWith("/hook/claude/prompt") && typed.length > 0
          ? { status: 200, body: { executionId: typed.shift()! } }
          : { status: 204 })

    return state
  }

  it("aborts the turn of the execution the interrupt names once, though vibestd answers it on every wait", async () => {
    const h = host()
    const vibestd = interrupting(h, [5])
    await h.start()
    await h.prompt("typed by the person", { kind: "composer" })
    await h.turnStart("typed by the person", "t1")
    vibestd.interrupt = 5
    await h.tick()
    await h.tick()
    await h.tick()
    assert.deepStrictEqual(h.aborted, ["t1"])
  })

  it("an interrupt for an execution that has ended aborts nothing in the turn that starts after it", async () => {
    const h = host()
    const vibestd = interrupting(h, [5, 6])
    await h.start()
    await h.prompt("first", { kind: "composer" })
    await h.turnStart("first", "t1")
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t1" })
    await settle()
    await h.prompt("second", { kind: "composer" })
    await h.turnStart("second", "t2")
    vibestd.interrupt = 5
    await h.tick()
    await h.tick()
    assert.deepStrictEqual(h.aborted, [])
  })

  it("an interrupt for the launch execution that arrives before its turn starts aborts that turn when it starts", async () => {
    const h = host(SESSION, 9)
    const vibestd = interrupting(h, [])
    await h.start()
    vibestd.interrupt = 9
    await h.tick()
    assert.deepStrictEqual(h.aborted, [], "no turn runs yet")
    vibestd.interrupt = undefined
    await h.turnStart("the launch task", "t0")
    await h.tick()
    assert.deepStrictEqual(h.aborted, ["t0"])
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

    h.state.answer = (r) => (r.url.endsWith("/live") ? { status: 200, body: { watched: true } } : { status: 204 })
    await step(h, { turnId: "t1", index: 0 })
    assert.deepStrictEqual(live(), [{ parts: [] }, { parts: [{ type: "reasoning", text: "" }] }])
    await h.fire(200)
    assert.deepStrictEqual(live()[2], {
      parts: [
        { type: "reasoning", text: "" },
        { type: "text", text: "I see" },
      ],
    })

    h.state.answer = (r) => (r.url.endsWith("/guard") ? { status: 200, body: {} } : { status: 204 })
    await h.preTool({ tool: "Bash", tool_use_id: "t1", command: "ls" })
    await settle()
    assert.deepStrictEqual(live().slice(3), [{ parts: [] }])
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

describe("Claude plugin requests", () => {
  it("a call the terminal asked the person about is reported as settled once, when it runs", async () => {
    const h = host()
    await h.start()
    const input = { command: "npm test" }
    const call = { tool: "Bash", tool_use_id: "t1", agentId: "a1", ...input }
    h.state.answer = (r) => (r.url.endsWith("/guard") ? { status: 200, body: {} } : { status: 204 })
    await h.hooks["tool.check"]!(h.$, { tool: "Bash", input, tool_use_id: "t1" }, async () => ({ decision: "ask" }))
    await h.hooks["tool.call"]!(h.$, call, (e: HookEvent) => h.hooks["tool.run"]!(h.$, e, async () => "ran"))
    await settle()
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/request")).map((r) => r.body),
      [{ type: "settled", tool_name: "Bash", tool_input: input, agent_id: "a1" }],
    )
  })

  const subagentAsks = async () => {
    const h = host()
    await h.start()
    h.state.answer = (r) => (r.url.endsWith("/guard") ? { status: 200, body: {} } : { status: 204 })
    const command = { tool_name: "Bash", tool_input: { command: "npm test" } }
    const client = Promise.withResolvers<HookEvent>()
    const terminal = Promise.withResolvers<void>()
    const finished = Promise.withResolvers<void>()
    const ran: Array<string> = []
    h.state.clients = client.promise

    const core = async (e: HookEvent) => {
      const check = { tool: "Bash", input: command.tool_input, tool_use_id: "t1", agentId: "a1" }
      await h.hooks["tool.check"]!(h.$, check, async () => ({ decision: "ask" }))
      const request = { hook_event_name: "PermissionRequest", agent_id: "a1", ...command }
      const { decision } = await h.hooks["classic.PermissionRequest"]!(h.$, request, async () => ({}))

      if (decision?.behavior === "deny") return { deny: decision.message }

      if (decision === undefined) await terminal.promise

      return h.hooks["tool.run"]!(h.$, e, async () => {
        ran.push(decision === undefined ? "terminal" : "client")
        await finished.promise

        return "done"
      })
    }

    const result = h.hooks["tool.call"]!(
      h.$,
      { tool: "Bash", tool_use_id: "t1", agentId: "a1", command: "npm test" },
      core,
    )

    await settle()

    const answered = async (decision: HookEvent) => {
      client.resolve({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } })
      await settle()
    }

    return { h, command, result, ran, terminal, finished, answered }
  }

  it("a client answers a subagent's call beside the dialog: yes runs it once, whatever the terminal says later", async () => {
    const { h, command, result, ran, terminal, finished, answered } = await subagentAsks()
    assert.deepStrictEqual(h.askedClients, [
      { hook_event_name: "PermissionRequest", agent_id: "a1", ...command, type: "asked" },
    ])
    await answered({ behavior: "allow" })
    assert.deepStrictEqual(ran, ["client"])
    terminal.resolve()
    await settle()
    finished.resolve()
    assert.strictEqual(await result, "done")
    assert.deepStrictEqual(ran, ["client"])
  })

  it("a client's no to a subagent's call runs nothing and tells the subagent why", async () => {
    const { result, ran, answered } = await subagentAsks()
    await answered({ behavior: "deny", message: "Use bun" })
    assert.deepStrictEqual(await result, { deny: "Use bun" })
    assert.deepStrictEqual(ran, [])
  })

  it("the terminal answers a subagent's call: it runs once and the clients' request is settled", async () => {
    const { h, command, result, ran, terminal, finished } = await subagentAsks()
    terminal.resolve()
    finished.resolve()
    assert.strictEqual(await result, "done")
    await settle()
    assert.deepStrictEqual(ran, ["terminal"])
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/request")).map((r) => r.body),
      [{ type: "settled", ...command, agent_id: "a1" }],
    )
  })

  const judged = async (h: ReturnType<typeof host>, verdict: HookEvent, reason = "Asks first") => {
    const event = { tool: "Bash", input: { command: "rm -rf /elsewhere" }, tool_use_id: "t1" }
    let classified = 0

    await h.hooks["tool.check"]!(h.$, event, async () => ({ decision: "ask", reason }))

    const answer = await h.hooks["tool.judge"]!(h.$, event, async () => {
      classified += 1

      return verdict
    })

    return { ...answer, classified }
  }

  it("auto mode asks the person about what the classifier blocks, and leaves what it allows and what another mod blocks", async () => {
    const h = host()
    await h.start()
    const blocked = { decision: "deny", reason: "Blocked by classifier" }
    assert.deepStrictEqual(await judged(h, blocked), { ...blocked, decision: "ask", classified: 1 })
    assert.deepStrictEqual(await judged(h, { decision: "allow" }), { decision: "allow", classified: 1 })
    const byMod = { ...blocked, plugin: "another" }
    assert.deepStrictEqual(await judged(h, byMod), { ...byMod, classified: 1 })
  })

  it("auto mode asks the person, not the classifier, about a removal Claude Code 2.1.358 calls dangerous", async () => {
    const h = host()
    await h.start()

    for (const reason of [
      "Dangerous rm operation detected: '/work/box/*/*'",
      "Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal.",
    ])
      assert.deepStrictEqual(await judged(h, { decision: "allow" }, reason), { decision: "ask", reason, classified: 0 })
  })

  it("a client's answer to a subagent's call in auto mode is not put to the classifier again", async () => {
    const { h, result, finished, answered } = await subagentAsks()
    await answered({ behavior: "allow" })
    const { decision, classified } = await judged(h, { decision: "deny" })
    assert.deepStrictEqual({ decision, classified }, { decision: "ask", classified: 0 })
    finished.resolve()
    await result
  })

  it("does nothing outside VIBEST: no take, no report, tool calls pass", async () => {
    const h = host({})
    await h.start()
    await h.executionComplete({ reason: "answer", answer: "x" })
    await h.prompt("hi", { kind: "composer" })
    assert.deepStrictEqual(await h.preTool({ tool: "Bash", command: "ls" }), { tool: "Bash", command: "ls" })
    assert.deepStrictEqual(await judged(h, { decision: "deny" }), { decision: "deny", classified: 1 })
    assert.deepStrictEqual(h.requests, [])
  })

  it("a session reports its execution end and the person's prompt", async () => {
    const h = host(WORKER)
    await h.start()
    await h.executionComplete({ reason: "answer", answer: "done" })
    await h.executionComplete({ reason: "answer", answer: "sub", agentId: "a1" })
    await h.prompt("next", { kind: "composer" })
    await settle()
    assert.deepStrictEqual(h.paths(), [
      "/api/hook/claude/ready",
      "/api/hook/claude/execution-end",
      "/api/hook/claude/prompt",
    ])
    const reported = h.requests.filter((r) => !r.url.endsWith("/wait"))
    assert.deepStrictEqual(reported[1]!.body, {
      type: "execution.end",
      reply: "done",
    })
    assert.deepStrictEqual(reported[2]!.body, { type: "input", text: "next" })
  })

  it("reports a main-loop compaction's start and end, a failed one too", async () => {
    const h = host(WORKER)
    await h.start()
    const compact = (e: HookEvent, next: () => Promise<object>) => h.hooks["session.compact"]!(h.$, e, next)
    await compact({ trigger: "auto" }, async () => ({ messages: [] }))
    await compact({ trigger: "precompute" }, async () => ({ messages: [] }))
    await compact({ trigger: "auto", agentId: "a1" }, async () => ({ messages: [] }))
    await compact({ trigger: "manual" }, () => Promise.reject(new Error("stopped"))).catch(() => undefined)
    await settle()
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [true, false, true, false].map((running) => ({ type: "compaction", running })),
    )
  })

  it("an execution end carries the plan's usage windows, and an API error with one used up is a usage limit", async () => {
    const h = host(WORKER)
    const resetsAt = "2026-12-24T03:00:00Z"
    await h.start()
    h.state.rateLimits = [{ kind: "five_hour", percentUsed: 42, resetsAt }]
    await h.executionComplete({ reason: "answer", answer: "done" })
    await settle()
    h.state.rateLimits = [{ kind: "five_hour", percentUsed: 100, resetsAt }]
    await h.executionComplete({ reason: "error", answer: "" })
    await settle()
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/execution-end")).map((r) => r.body),
      [
        {
          type: "execution.end",
          reply: "done",
          rateLimits: [{ kind: "five_hour", percentUsed: 42, resetsAt }],
        },
        {
          type: "execution.end",
          reply: "",
          failure: "usage limit reached",
          rateLimits: [{ kind: "five_hour", percentUsed: 100, resetsAt }],
        },
      ],
    )
  })

  it("an execution end is interrupted after an abort and names the failure of a refusal or an API error; only a person's prompt is reported", async () => {
    const h = host(WORKER)
    await h.start()
    await h.executionComplete({ reason: "aborted", answer: "" })
    await h.executionComplete({
      reason: "refusal",
      answer: "",
      refusal: { category: "cyber", explanation: "not that" },
    })
    await h.executionComplete({ reason: "refusal", answer: "", refusal: { category: null, explanation: null } })
    await h.executionComplete({ reason: "error", answer: " API Error: 500 " })
    await h.prompt("a notification", { kind: "task-notification" })
    await settle()
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/execution-end")).map((r) => r.body),
      [
        { type: "execution.end", reply: "", interrupted: true },
        { type: "execution.end", reply: "", failure: "refusal: cyber: not that" },
        { type: "execution.end", reply: "", failure: "refusal: the model refused to answer" },
        { type: "execution.end", reply: " API Error: 500 ", failure: "error: the execution ended on an API error" },
      ],
    )
    assert.lengthOf(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")),
      0,
    )
  })

  it("a turn Claude starts by itself is reported at its start, and its end says that nobody prompted it", async () => {
    const h = host(WORKER)
    h.state.answer = (r) =>
      r.url.endsWith("/api/hook/claude/prompt") ? { status: 200, body: { executionId: 8 } } : { status: 204 }
    await h.start()
    await h.prompt("start a helper", { kind: "composer" })
    await h.turnStart("start a helper", "t1")
    await h.executionComplete({ reason: "answer", answer: "waiting", turnId: "t1" })
    const helperEnded = "<task-notification>the helper ended</task-notification>"
    await h.prompt(helperEnded, { kind: "task-notification" })
    await h.turnStart(helperEnded, "t2")
    await h.executionComplete({ reason: "answer", answer: "the last word", turnId: "t2" })
    await h.prompt("thanks", { kind: "composer" })
    await h.turnStart("thanks", "t3")
    await h.executionComplete({ reason: "answer", answer: "bye", turnId: "t3" })
    await settle()

    const reports = h.requests.flatMap((r) =>
      r.url.endsWith("/prompt") || r.url.endsWith("/execution-end") ? [r.body] : [],
    )

    assert.deepStrictEqual(reports, [
      { type: "input", text: "start a helper" },
      { type: "execution.end", reply: "waiting", executionId: 8 },
      { type: "started" },
      { type: "execution.end", reply: "the last word", executionId: 8, own: true },
      { type: "input", text: "thanks" },
      { type: "execution.end", reply: "bye", executionId: 8 },
    ])
  })

  it("a report vibestd did not take is tried again later", async () => {
    const h = host(WORKER)
    let down = true
    h.state.answer = () => (down ? new Error("ECONNREFUSED") : { status: 204 })
    await h.executionComplete({ reason: "answer", answer: "done" })
    await settle()
    down = false
    await h.fire(1000)
    assert.deepStrictEqual(h.paths(), ["/api/hook/claude/execution-end", "/api/hook/claude/execution-end"])
    await h.fire(2000)
    assert.lengthOf(h.paths(), 2, "taken: no more tries")
  })

  it("the launch execution named by the ready answer starts busy, accepts Turn 1, blocks mid-turn take, clears on settle or composer input, and lets inbox take bind Turn 2", async () => {
    const h = host(WORKER, 7)
    const takes = [batch(12, [{ sender: { type: "vibest" }, text: "pulled" }], "pulled")]
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.tick()
    assert.deepStrictEqual(idleTakes(h), [], "never polls /inbox/take while Turn 1 is running")
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [{ type: "accepted", executionId: 7 }],
    )
    await h.executionComplete({ reason: "answer", answer: "first" })
    await h.executionComplete({ reason: "answer", answer: "second" })
    await h.tick()
    await h.draw()
    await h.prompt("Message from Vibest\npulled", ownSubmit)
    await h.executionComplete({ reason: "answer", answer: "from pull" })
    await settle()
    const ends = h.requests.filter((r) => r.url.endsWith("/execution-end")).map((r) => r.body)
    assert.deepStrictEqual(ends, [
      {
        type: "execution.end",
        reply: "first",
        executionId: 7,
      },
      {
        type: "execution.end",
        reply: "second",
      },
      {
        type: "execution.end",
        reply: "from pull",
        executionId: 12,
      },
    ])

    const launchArgv = host(WORKER, 9)
    await launchArgv.start()
    await launchArgv.prompt("initial launch argv prompt", { kind: "composer" })
    await launchArgv.executionComplete({ reason: "answer", answer: "turn 1 answer" })
    await settle()
    assert.deepStrictEqual(
      launchArgv.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [{ type: "accepted", executionId: 9 }],
    )
    assert.deepStrictEqual(
      launchArgv.requests.filter((r) => r.url.endsWith("/execution-end")).map((r) => r.body),
      [
        {
          type: "execution.end",
          reply: "turn 1 answer",
          executionId: 9,
        },
      ],
    )

    const userPrompted = host(WORKER, 11)
    await userPrompted.start()
    await userPrompted.prompt("initial launch argv prompt", { kind: "composer" })
    await userPrompted.prompt("typed by user", { kind: "composer" })
    await userPrompted.executionComplete({ reason: "answer", answer: "user reply" })
    await settle()
    const userEnds = userPrompted.requests.filter((r) => r.url.endsWith("/execution-end")).map((r) => r.body)
    assert.deepStrictEqual(userEnds, [
      {
        type: "execution.end",
        reply: "user reply",
      },
    ])
  })
})

describe("Claude plugin launch execution", () => {
  it("a first ready that fails still binds Turn 1 when a retry answers before the turn is reported", async () => {
    const h = host(WORKER)
    let readies = 0

    h.state.answer = (r) =>
      r.url.endsWith("/api/hook/claude/ready")
        ? ++readies === 1
          ? new Error("ECONNREFUSED")
          : { status: 200, body: { executionId: 7 } }
        : { status: 204 }

    await h.start()
    const typed = h.prompt("initial launch argv prompt", { kind: "composer" })
    await settle()
    const ended = h.executionComplete({ reason: "answer", answer: "turn 1 answer" })
    await settle()
    assert.deepStrictEqual(h.paths(), ["/api/hook/claude/ready"], "nothing is reported before the ready is answered")
    await h.fire(1000)
    await Promise.all([typed, ended])
    await settle()
    assert.deepStrictEqual(h.paths(), [
      "/api/hook/claude/ready",
      "/api/hook/claude/ready",
      "/api/hook/claude/prompt",
      "/api/hook/claude/execution-end",
    ])

    const reported = h.requests
      .filter((r) => r.url.includes("/api/hook/claude/") && !r.url.endsWith("/ready"))
      .map((r) => r.body)

    assert.deepStrictEqual(reported, [
      { type: "accepted", executionId: 7 },
      { type: "execution.end", reply: "turn 1 answer", executionId: 7 },
    ])
  })

  const reported = (h: ReturnType<typeof host>) =>
    h.requests.filter((r) => /\/(prompt|execution-end)$/.test(r.url)).map((r) => r.body)

  const unsent = [
    { type: "accepted", executionId: 7 },
    {
      type: "execution.end",
      reply: "",
      failure: "Claude Code did not start its first message within 60 s; it may still stand in its input field",
      executionId: 7,
    },
  ]

  it("a launch whose turn has not started 60 s after ready ends with an error, and the next message is taken", async () => {
    const h = host(WORKER, 7)
    const takes = [batch(12, [{ sender: { type: "vibest" }, text: "later" }], "later")]
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.tick()
    assert.deepStrictEqual(idleTakes(h), [])
    await h.fire(plugin.LAUNCH_START_MS)
    assert.deepStrictEqual(reported(h), unsent)
    await h.tick()
    assert.lengthOf(idleTakes(h), 1)
    await h.draw()
    await h.prompt("Message from Vibest\nlater", ownSubmit)
    await h.turnStart("Message from Vibest\nlater", "t1")
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t1" })
    await settle()
    assert.deepStrictEqual(reported(h).slice(2), [
      { type: "accepted", messageIds: [12] },
      { type: "execution.end", reply: "done", executionId: 12 },
    ])
  })

  it("a launch that was a command starts no turn and ends without an error", async () => {
    const h = host(WORKER, 7)
    await h.start()
    await h.hooks["command.run"]!(
      h.$,
      { command: "rename", args: "", origin: { kind: "composer" } },
      async (e: HookEvent) => e,
    )
    await h.fire(plugin.LAUNCH_START_MS)
    assert.deepStrictEqual(reported(h), [
      { type: "accepted", executionId: 7 },
      { type: "execution.end", reply: "", executionId: 7 },
    ])
  })

  it("a launch whose turn started within the 60 s keeps its execution, however long the turn takes", async () => {
    const h = host(WORKER, 7)
    await h.start()
    await h.prompt("initial launch argv prompt", { kind: "composer" })
    await h.turnStart("initial launch argv prompt", "t1")
    await h.fire(plugin.LAUNCH_START_MS)
    assert.deepStrictEqual(reported(h), [{ type: "accepted", executionId: 7 }])
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t1" })
    await settle()
    assert.deepStrictEqual(reported(h).slice(1), [{ type: "execution.end", reply: "done", executionId: 7 }])
  })

  it("a turn that starts after the launch ended unsent does not get the launch's execution", async () => {
    const h = host(WORKER, 7)
    await h.start()
    await h.fire(plugin.LAUNCH_START_MS)
    await h.prompt("initial launch argv prompt", { kind: "composer" })
    await h.turnStart("initial launch argv prompt", "t1")
    await h.executionComplete({ reason: "answer", answer: "late", turnId: "t1" })
    await settle()
    assert.deepStrictEqual(reported(h), [
      ...unsent,
      { type: "input", text: "initial launch argv prompt" },
      { type: "execution.end", reply: "late" },
    ])
  })
})

describe("Claude plugin inbox", () => {
  it("takes only while idle; each draw submits one batch's line; its own submit reports the accepted execution and gets the full text as context, unless the line already ends with it", async () => {
    const h = host()
    const environmentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

    const takes = [
      batch(
        1,
        [
          {
            sender: {
              type: "session",
              agent: "general",
              title: "Upgrade",
              environmentId,
              sessionId: "ses_6b8b00e4111141118111111111",
            },
            text: "hello",
          },
          { sender: { type: "vibest" }, text: "gone" },
        ],
        "full A",
      ),
      batch(2, [{ sender: { type: "vibest" }, text: "x" }], "full B"),
      batch(3, [{ sender: { type: "vibest" }, text: "w1 exited." }], "w1 exited."),
    ]

    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.tick()
    assert.deepStrictEqual(h.submitted, [], "the take does not submit")
    assert.strictEqual(h.state.redraws, 1)
    assert.lengthOf(idleTakes(h), 1, "no second take while a batch waits")
    assert.strictEqual(await h.draw(), "drawn", "draws nothing of its own")

    const first = [
      "Message from @General · Upgrade (ses_6b8b00e4111141118111111111)",
      "",
      "Message from Vibest",
      "gone",
    ].join("\n")

    assert.deepStrictEqual(h.submitted, [first])
    const own = await h.prompt(first, ownSubmit)
    await settle()
    assert.deepStrictEqual((own as { context: string[] }).context, ["full A"])
    assert.deepStrictEqual(h.requests.at(-1)!.body, {
      type: "accepted",
      messageIds: [1],
    })
    await h.turnStart(first, "t1")
    await h.tick()
    assert.lengthOf(idleTakes(h), 1, "no take while the execution runs")
    await h.executionComplete({ reason: "answer", answer: "done" })
    await settle()
    assert.deepStrictEqual(h.requests.filter((r) => r.url.endsWith("/execution-end")).at(-1)?.body, {
      type: "execution.end",
      reply: "done",
      executionId: 1,
    })
    await h.tick()
    await h.draw()
    assert.deepStrictEqual(h.submitted.at(-1), "Message from Vibest\nx")
    assert.notProperty(await h.prompt("Message from Vibest\nx", { kind: "composer" }), "context")
    assert.deepStrictEqual(((await h.prompt("Message from Vibest\nx", ownSubmit)) as { context: string[] }).context, [
      "full B",
    ])
    await h.executionComplete({ reason: "answer", answer: "done" })
    await h.tick()
    await h.draw()
    assert.deepStrictEqual(h.submitted.at(-1), "Message from Vibest\nw1 exited.")
    assert.notProperty(
      await h.prompt("Message from Vibest\nw1 exited.", ownSubmit),
      "context",
      "a line that already ends with the full text gets no context",
    )
  })

  it("messages of one sender show the same line and each gets its own text, also after one entered without this hook", async () => {
    const h = host()

    const sender = {
      type: "session" as const,
      environmentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      sessionId: "ses_6b8b00e4111141118111111111",
    }

    const line = "Message from ses_6b8b00e4111141118111111111"

    const takes = ["one", "two", "three"].map((text, i) => batch(i + 1, [{ sender, text }], `full ${text}`))
    h.state.answer = (r) => inbox(r, takes)
    await h.start()

    const next = async () => {
      await h.tick()
      await h.draw()
    }

    const end = () => h.executionComplete({ reason: "answer", answer: "done" })
    const context = async () => ((await h.prompt(line, ownSubmit)) as { context: string[] }).context

    await next()
    assert.deepStrictEqual(await context(), ["full one"])
    await end()
    await next()
    await end()
    await next()
    assert.deepStrictEqual(await context(), ["full three"])
    assert.deepStrictEqual(h.submitted, [line, line, line])
  })

  it("a subagent that starts a turn while the session is idle does not hold the inbox", async () => {
    const h = host()
    const takes: Array<Answer> = []
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.turnStart("first", "t1")
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t1" })
    await h.hooks["turn.start"]!(h.$, { text: "go on", turnId: "a1", agentId: "agent-1" }, async (e: HookEvent) => e)
    takes.push(batch(4, [{ sender: { type: "vibest" }, text: "later" }], "later"))
    await h.tick()
    assert.lengthOf(idleTakes(h), 1)
    await h.draw()
    assert.deepStrictEqual(h.submitted, ["Message from Vibest\nlater"])
  })

  it("a submit Claude refuses is reported once for its execution and not submitted again", async () => {
    const h = host()
    const takes = [batch(1, [{ sender: { type: "vibest" }, text: "same" }], "first")]
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.tick()
    h.state.submit = async () => ({ drop: "the session was stopped and nobody has sent input since" })
    await h.draw()
    await h.draw()
    await settle()
    assert.deepStrictEqual(h.submitted, ["Message from Vibest\nsame"])
    const refusals = h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt"))
    assert.deepStrictEqual(
      refusals.map((r) => r.body),
      [{ type: "accepted", messageIds: [1], refused: true }],
    )
  })

  it("a submit Claude refuses while the box holds a draft is reported with the draft, and the batch is asked for again once the box is empty", async () => {
    const h = host()
    const takes = [batch(1, [{ sender: { type: "vibest" }, text: "same" }], "first")]
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.tick()
    h.state.submit = async () => ({ drop: "the session was stopped and nobody has sent input since" })
    h.state.box = "half a sentence"
    await h.draw()
    takes.push(batch(1, [{ sender: { type: "vibest" }, text: "same" }], "first"))
    await h.tick()
    await h.tick()
    assert.lengthOf(idleTakes(h), 1, "nothing is taken while the draft stays")
    h.state.box = ""
    await h.tick()
    await h.draw()
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [
        { type: "accepted", messageIds: [1], refused: true, draft: true },
        { type: "accepted", messageIds: [1], refused: true },
      ],
    )
  })

  it("the last sent prompt that Claude puts back into the box is no draft", async () => {
    const h = host()
    const takes: Array<Answer> = []
    h.state.answer = (r) => inbox(r, takes)
    await h.start()
    await h.prompt("fix the bug", { kind: "composer" })
    await h.turnStart("fix the bug", "t1")
    await h.executionComplete({ reason: "aborted", answer: "", turnId: "t1" })
    await settle()
    takes.push(batch(1, [{ sender: { type: "vibest" }, text: "same" }], "first"))
    await h.tick()
    h.state.submit = async () => ({ drop: "the session was stopped and nobody has sent input since" })
    h.state.box = "fix the bug"
    await h.draw()
    assert.deepStrictEqual(h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).at(-1)?.body, {
      type: "accepted",
      messageIds: [1],
      refused: true,
    })
  })

  it("a wake line typed after a draft Claude put back still takes the pending messages by its id", async () => {
    const h = host()
    h.state.answer = (r) =>
      (r.body as { wake?: string }).wake === "ab12cd"
        ? { status: 200, body: { messageIds: [1], content: "first", detail: [] } }
        : inbox(r, [])

    await h.start()

    const draft = "my draft vibest: you have new messages [ab12cd]"
    const entered = (await h.prompt(draft, { kind: "composer" })) as { context?: string[] }
    await settle()
    assert.deepStrictEqual(entered.context, ["first"])
  })

  it("after a refused submit it stops asking until a turn starts; the wake line vibestd types takes the pending messages by its id as context and reports them accepted, not a typed prompt", async () => {
    const h = host()
    const takes = [batch(1, [{ sender: { type: "vibest" }, text: "same" }], "first")]
    h.state.answer = (r) => {
      if ((r.body as { wake?: string }).wake === "k7q2xa")
        return { status: 200, body: { messageIds: [1], content: "first", detail: [] } }

      return inbox(r, takes)
    }

    await h.start()
    await h.tick()
    h.state.submit = async () => ({ drop: "the session was stopped and nobody has sent input since" })
    await h.draw()
    await settle()
    const waits = () => h.requests.filter((r) => r.url.endsWith("/wait")).length
    const before = waits()
    await h.tick()
    await h.tick()
    assert.strictEqual(waits(), before, "no wait while woke")
    const wakeLine = "vibest: you have new messages [k7q2xa]"
    const entered = (await h.prompt(wakeLine, { kind: "composer" })) as { context?: string[] }
    await settle()
    assert.deepStrictEqual(entered.context, ["first"])
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).map((r) => r.body),
      [
        { type: "accepted", messageIds: [1], refused: true },
        { type: "accepted", messageIds: [1] },
      ],
    )
    await h.turnStart("vibest: you have new messages [k7q2xa]", "t1")
    await h.tick()
    assert.isAbove(waits(), before, "asks again once a turn starts")
  })

  it("a wait that was already open when Claude refused a submit takes nothing more: the wake line alone announces the message, and a turn takes what still waits", async () => {
    const h = host()
    const same = () => batch(1, [{ sender: { type: "vibest" }, text: "same" }], "first")
    const takes = [same()]
    const open = Promise.withResolvers<void>()
    h.state.answer = (r) => inbox(r, takes)
    await h.start()

    h.state.answer = async (r) => {
      if (r.url.endsWith("/wait")) await open.promise

      return inbox(r, takes)
    }

    await h.tick()
    h.state.submit = async () => ({ drop: "the session was stopped and nobody has sent input since" })
    await h.draw()
    takes.push(same())
    open.resolve()
    await settle()
    await h.draw()
    assert.lengthOf(idleTakes(h), 1, "the returned message is left to the wake line")
    assert.lengthOf(h.submitted, 1)

    await h.turnStart("next", "t1")
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t1" })
    await h.tick()
    assert.lengthOf(idleTakes(h), 2, "takes again after a turn")
  })

  it("while a turn runs it takes steers with turn: true and submits them at once with wait: false; its own submit gets the full text and reports it accepted", async () => {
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
    assert.deepStrictEqual(h.requests.filter((r) => r.url.endsWith("/api/hook/claude/prompt")).at(-1)?.body, {
      type: "accepted",
      messageIds: [8],
    })
  })

  it("says so once vibestd stops answering, and clears it when it answers again", async () => {
    const h = host()
    let down = true
    h.state.answer = () => (down ? new Error("ENOENT") : { status: 204 })
    await h.start()

    for (let i = 1; i < plugin.POLL_FAILURES_SHOWN; i++) await h.tick()
    assert.lengthOf(h.statuses, 1)
    assert.match(h.statuses[0]!, /vibestd does not answer/)
    await h.tick()
    down = false
    await h.tick()
    assert.deepStrictEqual(h.statuses.at(-1), undefined)
  })
})

describe("Claude plugin protocol mismatch", () => {
  const mismatch = {
    error: "vibest was updated to 9.9.9; run vibest server restart --agents to restart this agent on it",
    protocol: 99,
    version: "9.9.9",
    message: "vibest was updated to 9.9.9; run vibest server restart --agents to restart this agent on it",
    action: "vibest server restart --agents",
  }

  it("a 409 puts vibestd's message and action on the status line, takes on quietly, and clears once it goes through", async () => {
    const h = host()
    let refused = true
    h.state.answer = () => (refused ? { status: 409, body: mismatch } : { status: 204 })
    await h.start()

    for (let i = 0; i < plugin.POLL_FAILURES_SHOWN + 1; i++) await h.tick()
    assert.isNotEmpty(h.statuses)
    assert.isTrue(h.statuses.every((t) => t === `VIBEST: ${mismatch.error}`))
    refused = false
    await h.tick()
    assert.deepStrictEqual(h.statuses.at(-1), undefined)
  })

  it("the guard still refuses, with the mismatch and the command as its reason", async () => {
    const h = host(WORKER)
    h.state.answer = () => ({ status: 409, body: mismatch })
    const answer = await h.preTool({ tool: "Read" })
    assert.include(answer.deny, mismatch.error)
    assert.lengthOf(h.requests, 1)
  })
})

describe("Claude plugin guard", () => {
  it("vibestd's answer: a deny refuses, nothing lets the call through, a 4xx refuses with its reason", async () => {
    const h = host(WORKER)
    h.state.answer = () => ({ status: 200, body: { deny: "no" } })
    assert.deepStrictEqual(await h.preTool({ tool: "Write", file_path: "/x", tool_use_id: "t" }), { deny: "no" })
    assert.deepStrictEqual(h.requests[0]!.body, { tool_name: "Write", tool_input: { file_path: "/x" }, cwd: "/work" })
    h.state.answer = () => ({ status: 200, body: {} })
    assert.deepStrictEqual(await h.preTool({ tool: "Read" }), { tool: "Read" })
    h.state.answer = () => ({ status: 403, body: { error: "session w1 is not in project 7" } })
    assert.match((await h.preTool({ tool: "Read" })).deny, /not in project 7/)
  })

  it("nothing answering: tried again after 100, 300 and 900 ms, then refused", async () => {
    const h = host(WORKER)
    h.state.answer = () => new Error("ECONNREFUSED")
    const answer = h.preTool({ tool: "Read" })
    await settle()

    for (const ms of plugin.GUARD_BACKOFF_MS) await h.fire(ms)
    assert.deepStrictEqual(await answer, { deny: plugin.UNREACHABLE })
    assert.lengthOf(h.requests, 4)
  })
})
