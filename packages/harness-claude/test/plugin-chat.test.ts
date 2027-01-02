import { assert, describe, it } from "@effect/vitest"
import type { HarnessState } from "@vibest/schema/harness-state"
import type { Taken } from "@vibest/schema/session"

import { accepted, type HookEvent, host, ownSubmit, plugin, settle } from "./host.ts"

describe("Claude plugin chat", () => {
  const chatting = async (run: (command: string, args: string) => Promise<{ readonly text?: string }>) => {
    const h = host()
    const orders: Array<object> = []
    const takes: Array<Taken> = []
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

    h.state.answer = (r) => {
      if (r.url.endsWith("/wait")) {
        const switchModel = orders.shift()

        return { status: 200, body: { ready: switchModel === undefined && takes.length > 0, switchModel } }
      }

      const taken = r.url.endsWith("/take") ? takes.shift() : undefined

      return accepted(r) ?? (taken === undefined ? { status: 204 } : { status: 200, body: taken })
    }

    await h.start()

    const bodies = (route: string) =>
      h.requests.filter((r) => r.url.endsWith(`/api/hook/claude/${route}`)).map((r) => r.body)

    const reports = () => bodies("state") as ReadonlyArray<HarnessState.Report>

    return {
      h,
      bodies,
      reports,
      models: () => reports().flatMap(({ model }) => (model === undefined ? [] : [model])),
      switchTo: (next: string) => void (model = next),
      prints: async (text: string, kind = "plugin") => {
        const row = `<local-command-stdout>${text}</local-command-stdout>`
        const message = { type: "user", content: [{ type: "text", text: row }] }
        const append = { door: "command", origin: { kind }, message }
        await h.hooks["session.append"]!(h.$, append, async (e: HookEvent) => e)
      },
      pick: async (id: string | null, variant: string | null = null) => {
        orders.push({ switchId: "s1", model: id === null ? null : { providerId: null, id }, variant })
        await h.tick()
        await h.draw()
      },
      command: async (name: string, text: string) => {
        const command = { name, text }
        takes.push({ messageIds: [7], content: `/${name} ${text}`, detail: [], command })
        await h.tick()
        await h.draw()
      },
      outcomes: () => reports().flatMap(({ switched }) => (switched === undefined ? [] : [switched.failure])),
    }
  }

  it("reports what Claude runs with, and tells the commands that only work in the terminal apart", async () => {
    const { reports } = await chatting(async () => ({}))
    assert.deepStrictEqual(reports(), [
      {
        model: { providerId: null, id: "claude-opus-5-6", variant: null },
        usage: { window: { measured: 4200, limit: 200_000 } },
        commands: [
          { name: "compact", description: "Compact the conversation", terminal: false },
          { name: "model", description: "Change the model", terminal: true },
          { name: "review", description: "Review the change", terminal: false },
        ],
      },
    ])
  })

  it("says again what vibestd did not take", async () => {
    const { h, pick, models, switchTo } = await chatting(async (_command, args) => {
      if (args === "nope") return { text: "Model **nope** not found" }
      switchTo(args)

      return { text: `Set model to ${args}` }
    })

    const { answer } = h.state
    h.state.answer = (r) => (r.url.endsWith("/state") ? { status: 403 } : answer(r))
    await pick("claude-sonnet-5-6")
    h.state.answer = answer
    await pick("nope")
    await pick("nope")
    assert.deepStrictEqual(
      models().map(({ id }) => id),
      ["claude-opus-5-6", "claude-sonnet-5-6", "claude-sonnet-5-6"],
    )
  })

  it("switches the model and the effort with Claude's own commands, and says what Claude refused", async () => {
    const ran: Array<string> = []

    const { pick, outcomes, models, switchTo } = await chatting(async (command, args) => {
      ran.push(`/${command} ${args}`)

      if (args === "claude-sonnet-5-6") switchTo(args)

      if (command === "model") return { text: args === "nope" ? "Model **nope** not found" : `Set model to ${args}` }

      return {
        text:
          args === "high"
            ? "Set effort level to \u001b[1mhigh\u001b[22m (saved as your default for new sessions)"
            : "Not applied: CLAUDE_CODE_EFFORT_LEVEL=high overrides effort this session",
      }
    })

    await pick("claude-sonnet-5-6", "high")
    await pick("nope", "low")
    await pick(null, "low")

    assert.deepStrictEqual(ran, ["/model claude-sonnet-5-6", "/effort high", "/model nope", "/effort low"])
    assert.deepStrictEqual(outcomes(), [
      null,
      "Model nope not found",
      "Not applied: CLAUDE_CODE_EFFORT_LEVEL=high overrides effort this session",
    ])
    assert.deepStrictEqual(models().at(-1), { providerId: null, id: "claude-sonnet-5-6", variant: "high" })
  })

  it("a change Claude answers only in the conversation ends with that answer", async () => {
    const said = ["Set effort level to low", "Model switch was blocked by a hook: not here"]

    const { pick, outcomes, prints } = await chatting(async () => {
      await prints(said.shift()!)

      return {}
    })

    await pick(null, "low")
    await pick("x")
    assert.deepStrictEqual(outcomes(), [null, "Model switch was blocked by a hook: not here"])
  })

  it("a model is changed only when Claude says so of the one that was picked", async () => {
    const { h, pick, outcomes, prints } = await chatting(async () => ({}))

    const switched = (requested_model: string) =>
      h.hooks["classic.PostModelSwitch"]!(h.$, { requested_model }, async (e: HookEvent) => e)

    await pick("haiku")
    await switched("sonnet")
    await prints("Set model to Sonnet 5.5", "composer")
    await prints("Set effort level to low")
    await h.tick()

    await pick("haiku")
    await switched("haiku")
    await h.tick()
    assert.deepStrictEqual(outcomes(), ["Claude did not change it", null])
  })

  it("how a change ended is told also when Claude does not say what it runs with", async () => {
    const { h, pick, reports } = await chatting(async () => ({ text: "Set effort level to low" }))

    Object.assign(h.$.session, { usage: () => Promise.reject(new Error("not now")) })
    await pick(null, "low")
    assert.deepStrictEqual(reports().at(-1), { switched: { switchId: "s1", failure: null } })
  })

  it("what Claude runs with reaches vibest in the order it changed, and only what changed", async () => {
    const { h, prints, reports, models } = await chatting(async () => ({}))
    let go = () => {}

    Object.assign(h.$.session, { cwd: () => new Promise((resolve) => (go = () => resolve("/work"))) })
    await prints("Set effort level to high", "composer")
    await settle()
    Object.assign(h.$.session, { cwd: async () => "/work" })
    await prints("Set effort level to low", "composer")
    await settle()
    go()
    await settle()
    assert.deepStrictEqual(
      models().map(({ variant }) => variant),
      [null, "high", "low"],
    )
    assert.deepStrictEqual(reports().slice(1).map(Object.keys), [["model"], ["model"]])
  })

  it("a command that starts a turn is the message of that turn, not a prompt of its own", async () => {
    const { h, bodies, command } = await chatting(() => new Promise(() => {}))
    await command("review", "the plan")
    assert.deepStrictEqual(bodies("prompt"), [{ type: "accepted", messageIds: [7] }])

    const submitted = { text: "/review the plan", origin: ownSubmit, command: "review" }
    await h.hooks["prompt.submit"]!(h.$, submitted, async (e: HookEvent) => e)
    await h.turnStart("/review the plan", "t1")
    await h.executionComplete({ turnId: "t1", reason: "done", answer: "Looks good" })
    await settle()
    assert.lengthOf(bodies("prompt"), 1)
    assert.deepStrictEqual(bodies("execution-end"), [{ type: "execution.end", reply: "Looks good", executionId: 7 }])
  })

  it("a command that starts no turn ends with what Claude printed, or with why it failed", async () => {
    const { bodies, command } = await chatting(async (name) => {
      if (name === "review") throw new Error("no such command")

      return { text: "Compacted" }
    })

    await command("compact", "keep the plan")
    await command("review", "gone")
    const end = { type: "execution.end", own: true, executionId: 7 }
    assert.deepStrictEqual(bodies("execution-end"), [
      { ...end, reply: "Compacted" },
      { ...end, reply: "", failure: "no such command" },
    ])
  })

  it("a compaction that failed ends as failed, with what Claude printed as the reason", async () => {
    const refusal = "Error during compaction: the request is too long"

    const { h, bodies, command } = await chatting(async () => {
      const compact = h.hooks["session.compact"]!(h.$, { trigger: "manual" }, () => Promise.reject(new Error(refusal)))
      await compact.catch(() => undefined)

      return { text: refusal }
    })

    await command("compact", "")
    const end = { type: "execution.end", own: true, executionId: 7 }
    assert.deepStrictEqual(bodies("execution-end"), [{ ...end, reply: "", failure: refusal }])
  })

  it("answers Claude's question about a new model only for the model the person picked in the chat", async () => {
    let done = () => {}
    const { h, pick } = await chatting(() => new Promise((resolve) => (done = () => resolve({}))))

    const asked = (requested_model: string, own: HookEvent = {}) =>
      h.hooks["classic.PreModelSwitch"]!(h.$, { requested_model }, async () => own)

    assert.deepStrictEqual(await asked("haiku"), {}, "a change in the terminal")
    await pick("haiku")
    assert.deepStrictEqual(await asked("haiku"), { permissionDecision: "allow" })
    assert.deepStrictEqual(await asked("sonnet"), {}, "another change while this one runs")
    assert.deepStrictEqual(await asked("haiku", { permissionDecision: "deny" }), { permissionDecision: "deny" })
    assert.deepStrictEqual(await asked("haiku", { block: "no" }), { block: "no" })
    done()
    await settle()
    assert.deepStrictEqual(await asked("haiku"), {}, "the command has returned")
  })

  it("a change in the terminal is reported without a turn, and an effort that is not known is not shown", async () => {
    const { h, prints, reports, models, switchTo } = await chatting(async () => ({}))

    const effort = async (text?: string) => {
      const run = { command: "effort", args: "", origin: { kind: "composer" } }
      await h.hooks["command.run"]!(h.$, run, async () => ({ text }))
      await settle()

      return models().at(-1)!.variant
    }

    assert.strictEqual(await effort("Set effort level to max"), "max")
    assert.strictEqual(await effort("Couldn't set effort level: no"), "max")
    assert.isNull(await effort())
    await effort("Set effort level to low")

    await prints("Set effort level to \u001b[1mmedium\u001b[22m", "composer")
    await settle()
    assert.strictEqual(models().at(-1)!.variant, "medium", "Claude says it only in the conversation")

    switchTo("claude-haiku-5-5")
    await h.hooks["classic.PostModelSwitch"]!(h.$, {}, async (e: HookEvent) => e)
    await settle()
    assert.deepStrictEqual(models().at(-1), { providerId: null, id: "claude-haiku-5-5", variant: null })

    const before = reports().length
    Object.assign(h.$.session, { usage: async () => ({ context: { window: 200_000 } }) })
    await h.hooks["session.measure"]!(h.$, { changed: ["cost"] }, async (e: HookEvent) => e)
    await settle()
    assert.strictEqual(reports().length, before)
    await h.hooks["session.measure"]!(h.$, { changed: ["context"] }, async (e: HookEvent) => e)
    await settle()
    assert.deepStrictEqual(reports().slice(before), [{ usage: null }])
  })

  it("says what the last finished turn used, and nothing for a turn that does not say", async () => {
    const { h, reports } = await chatting(async () => ({}))
    const window = { measured: 4200, limit: 200_000 }
    const usage = { input_tokens: 7157, output_tokens: 1200, cache_read_input_tokens: 64 }

    await h.turnStart("go", "t1")
    await h.executionComplete({ turnId: "t1", reason: "answer", answer: "done", usage })
    await settle()
    assert.deepStrictEqual(reports().at(-1), { usage: { window, turn: { written: 1200, cached: 64 } } })

    await h.turnStart("go", "t2")
    await h.executionComplete({ turnId: "t2", reason: "aborted", answer: "" })
    await settle()
    assert.deepStrictEqual(reports().at(-1), { usage: { window } })
  })
})

describe("Claude plugin started with /compact", () => {
  const refusal = "Error during compaction: the request is too long"

  const compacting = async () => {
    const h = host(undefined, 7)
    let finish = (_result: Promise<object>) => {}
    const compaction = new Promise<object>((resolve) => (finish = resolve))
    await h.start()

    const ran = h.hooks["command.run"]!(
      h.$,
      { command: "compact", args: "", origin: { kind: "composer" } },
      async () => {
        await h.hooks["session.compact"]!(h.$, { trigger: "manual" }, () => compaction).catch(() => undefined)

        return {}
      },
    )

    await settle()

    return {
      h,
      end: async (result: Promise<object>) => {
        finish(result)
        await ran
        await settle()
      },
      ends: () => h.requests.filter((r) => r.url.endsWith("/execution-end")).map((r) => r.body),
    }
  }

  it("a compaction that takes longer than 60 s ends the launch when it ends, done or with its reason", async () => {
    const launch = { type: "execution.end", reply: "", executionId: 7 }
    const long = await compacting()
    await long.h.fire(plugin.LAUNCH_START_MS)
    assert.deepStrictEqual(long.ends(), [])
    await long.end(Promise.resolve({}))
    assert.deepStrictEqual(long.ends(), [launch])

    const failing = await compacting()
    await failing.h.fire(plugin.LAUNCH_START_MS)
    await failing.end(Promise.reject(new Error(refusal)))
    assert.deepStrictEqual(failing.ends(), [{ ...launch, failure: refusal }])
  })

  it("a compaction that fails at once ends the launch with its reason, and the next prompt is a turn of its own", async () => {
    const { h, end, ends } = await compacting()
    await end(Promise.reject(new Error(refusal)))
    await h.prompt("go on", { kind: "composer" })
    await h.turnStart("go on", "t1")
    await h.fire(plugin.LAUNCH_START_MS)
    await h.executionComplete({ reason: "answer", answer: "done", turnId: "t1" })
    await settle()
    assert.deepStrictEqual(ends(), [
      { type: "execution.end", reply: "", failure: refusal, executionId: 7 },
      { type: "execution.end", reply: "done" },
    ])
    assert.deepInclude(
      h.requests.map((r) => r.body),
      { type: "input", text: "go on" },
    )
  })
})
