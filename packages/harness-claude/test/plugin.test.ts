/* oxlint-disable max-lines -- trial branch only: #1437 and #1449 both add tests here */
import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterAll, assert, describe, it } from "@effect/vitest"
import type { Taken } from "@vibest/schema/session"

type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json }

type HookEvent = { readonly [key: string]: Json }

type HookFilter = { readonly component?: string; readonly tool?: string }

type Plugin = {
  register: (
    on: (event: string, a: HookFilter | Function, b?: Function) => { catch: (handler: Function) => void },
  ) => void
  RETRY_MS: number
  QUEUED_START_MS: number
  POLL_FAILURES_SHOWN: number
  GUARD_BACKOFF_MS: ReadonlyArray<number>
  UNREACHABLE: string
}

const built = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-claude-plugin-"))
const pkg = path.join(import.meta.dirname, "..")
const r = childProcess.spawnSync("bun", ["script/build.ts", built, "0.0.0-test"], { cwd: pkg, encoding: "utf8" })

if (r.status !== 0) throw new Error(`build failed: ${r.stderr}`)

const hooks = JSON.parse(fs.readFileSync(path.join(built, "hooks/hooks.json"), "utf8")) as { modules: string[] }
const plugin = (await import(path.join(built, "hooks", hooks.modules[0]!))) as Plugin

afterAll(() => fs.rmSync(built, { recursive: true, force: true }))

const settle = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

type Request = { url: string; socketPath: string; headers: Record<string, string>; body: unknown }

type Answer = { status: number; body?: unknown } | Error

const SESSION = {
  VIBEST_SESSION_ID: "a1a10001-a1a1-4a1a-8a1a-a1a10001a1a1",
  VIBEST_HOME: "/vh",
}

const WORKER = { ...SESSION, VIBEST_SESSION_ID: "w1" }

const host = (env: Record<string, string> = SESSION, launch?: number, unknown?: string) => {
  const hooks: Record<string, Function> = {}
  const catches: Record<string, Function> = {}

  const on = (event: string, a: HookFilter | Function, b?: Function) => {
    if (event === unknown) throw new Error(`"${event}" is not an event`)
    hooks[event] = (b ?? a) as Function

    return { catch: (handler: Function) => void (catches[event] = handler) }
  }

  const requests: Request[] = []
  const submitted: string[] = []
  const waits: Array<boolean | undefined> = []
  const statuses: Array<string | undefined> = []
  const after: Array<{ ms: number; fn: () => void; cancelled: boolean }> = []
  const aborted: Array<string | undefined> = []

  const state = {
    conversation: "c1",
    redraws: 0,
    answer: (_r: Request): Answer | Promise<Answer> => ({ status: 204 }),
    submit: async (_text: string): Promise<{ text: string; drop?: undefined } | { drop: string }> => ({ text: "x" }),
    box: "",
    rateLimits: undefined as ReadonlyArray<{ kind: string; percentUsed: number; resetsAt?: string }> | undefined,
  }

  const $ = {
    env: { get: async (name: string) => env[name] },
    session: {
      id: async () => state.conversation,
      cwd: async () => "/work",
      usage: async () => {
        if (state.rateLimits === undefined) throw new Error("no usage in this test")

        return { rateLimits: state.rateLimits }
      },
    },
    plugin: { name: "vibest", root: "/p" },
    http: {
      fetch: async (url: string, init: { socketPath: string; headers: Record<string, string>; body: string }) => {
        const request = { url, socketPath: init.socketPath, headers: init.headers, body: JSON.parse(init.body) }
        requests.push(request)

        const a =
          launch !== undefined && url.endsWith("/api/hook/claude/ready")
            ? { status: 200, body: { executionId: launch } }
            : await state.answer(request)

        if (a instanceof Error) throw a

        return {
          status: a.status,
          ok: a.status < 300,
          headers: {},
          text: a.body === undefined ? "" : JSON.stringify(a.body),
        }
      },
    },
    prompt: {
      submit: (input: { text: string; wait?: boolean }) => {
        submitted.push(input.text)
        waits.push(input.wait)

        return state.submit(input.text)
      },
      read: async () => ({ text: state.box, cursor: state.box.length }),
    },
    ui: { invalidate: () => void (state.redraws += 1), status: (t: string | undefined) => void statuses.push(t) },
    turn: { abort: async (input: { turnId?: string }) => void aborted.push(input.turnId) },
    process: { run: async () => ({ exitCode: 0, stdout: "4242\n", stderr: "" }) },
    clock: {
      after: (ms: number, fn: () => void) => {
        const t = { ms, fn, cancelled: false }
        after.push(t)

        return { cancel: () => void (t.cancelled = true) }
      },
    },
  }

  plugin.register(on)
  const pass = async (e: HookEvent) => e

  return {
    hooks,
    catches,
    requests,
    $,
    submitted,
    waits,
    statuses,
    aborted,
    state,
    paths: () =>
      requests.flatMap((r) => {
        const p = r.url.replace("http://vibestd", "")

        return p === "/api/inbox/wait" ? [] : [p]
      }),
    start: async () => {
      await hooks["session.start"]!($, { cwd: "/work" }, pass)
      await settle()
    },
    tick: async (ms?: number) => {
      const due = (t: { ms: number }) => (ms === undefined ? t.ms === 0 || t.ms === plugin.RETRY_MS : t.ms === ms)

      for (const t of after.filter((t) => due(t) && !t.cancelled)) {
        t.cancelled = true
        t.fn()
      }

      await settle()
    },
    turnStart: async (text: string, turnId: string) => {
      await hooks["turn.start"]!($, { text, turnId }, pass)
      await settle()
    },
    draw: async () => {
      const r = await hooks["ui.render"]!($, { component: "AbovePrompt" }, async () => "drawn")
      await settle()

      return r
    },
    prompt: (text: string, origin: HookEvent) => hooks["prompt.submit"]!($, { text, origin }, pass),
    executionComplete: (event: HookEvent) => hooks["turn.complete"]!($, event, pass),
    preTool: (event: HookEvent) => hooks["tool.call"]!($, event, pass),
    fire: async (ms: number) => {
      for (const t of after.filter((t) => t.ms === ms && !t.cancelled)) {
        t.cancelled = true
        t.fn()
      }

      await settle()
    },
  }
}

const batch = (execution: number, detail: (typeof Taken.Encoded)["detail"], content: string) => ({
  status: 200,
  body: { messageIds: [execution], content, detail },
})

const ownSubmit = { kind: "plugin", name: "vibest" }

const accepted = (r: Request) => {
  const body = r.body as { messageIds?: ReadonlyArray<number>; refused?: boolean }

  return body.messageIds !== undefined && body.refused !== true
    ? { status: 200, body: { executionId: body.messageIds[0] } }
    : undefined
}

const inTurn = (r: Request) => (r.body as { turn?: boolean }).turn === true

const inbox = (r: Request, takes: Array<Answer>, steers: Array<Answer> = []): Answer =>
  accepted(r) ??
  (r.url.endsWith("/wait")
    ? { status: 200, body: { ready: takes.length + steers.length > 0 } }
    : r.url.endsWith("/take")
      ? ((inTurn(r) ? steers : takes).shift() ?? { status: 204 })
      : { status: 204 })

const idleTakes = (h: { requests: Request[] }) => h.requests.filter((r) => r.url.endsWith("/take") && !inTurn(r))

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

describe("Claude plugin requests", () => {
  it("a call the terminal asked the person about is reported as settled once, when it runs", async () => {
    const h = host()
    await h.start()
    const input = { command: "npm test" }
    const call = { tool: "Bash", tool_use_id: "t1", ...input }
    h.state.answer = (r) => (r.url.endsWith("/guard") ? { status: 200, body: {} } : { status: 204 })
    await h.hooks["tool.check"]!(h.$, { tool: "Bash", input, tool_use_id: "t1" }, async () => ({ decision: "ask" }))
    await h.hooks["tool.call"]!(h.$, call, (e: HookEvent) => h.hooks["tool.run"]!(h.$, e, async () => "ran"))
    await settle()
    assert.deepStrictEqual(
      h.requests.filter((r) => r.url.endsWith("/api/hook/claude/request")).map((r) => r.body),
      [{ type: "settled", tool_name: "Bash", tool_input: input }],
    )
  })

  it("does nothing outside VIBEST: no take, no report, tool calls pass", async () => {
    const h = host({})
    await h.start()
    await h.executionComplete({ reason: "answer", answer: "x" })
    await h.prompt("hi", { kind: "composer" })
    assert.deepStrictEqual(await h.preTool({ tool: "Bash", command: "ls" }), { tool: "Bash", command: "ls" })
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
      "hello",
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
    await h.turnStart("first", "t1")
    await h.executionComplete({ reason: "answer", answer: "first", turnId: "t1" })
    const typed = h.prompt("next", { kind: "composer" })
    await h.tick()
    await h.tick()
    await typed

    const hooks = h.requests
      .filter((r) => r.url.includes("/api/hook/claude/") && !r.url.endsWith("/ready"))
      .map((r) => r.url.split("/").at(-1))

    assert.deepStrictEqual(hooks, ["execution-end", "execution-end", "prompt"])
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
