import { assert, describe, it } from "@effect/vitest"

import { factsOf, runCommand, switchModel, turnOf } from "../src/chat.ts"
import type { Message, ModelRef } from "../src/opencode.ts"

const answer = (id: string, input: number): Message => ({
  id,
  type: "assistant",
  tokens: { input, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
})

const compaction: Message = { id: "c", type: "compaction", status: "completed" }

const host = (messages: ReadonlyArray<Message>, session: { variant?: string; reverted?: string } = {}) => {
  const did: Array<unknown> = []
  const model: ModelRef = { providerID: "zai", id: "glm-5.4", variant: session.variant ?? "high" }

  const note =
    (what: string) =>
    async <Input>(input: Input): Promise<void> =>
      void did.push([what, input])

  const ctx: Parameters<typeof factsOf>[0] = {
    location: { directory: "/work" },
    model: {
      list: async () => ({
        data: [
          {
            providerID: "zai",
            id: "glm-5.4",
            name: "GLM-5.4",
            variants: [{ id: "low" }, { id: "high" }],
            limit: { context: 200_000 },
          },
        ],
      }),
    },
    command: { list: async () => ({ data: [{ name: "init", description: "Write the rules" }] }) },
    skill: { list: async () => ({ data: [{ id: "release", description: "Release it" }, { id: "init" }] }) },
    session: {
      get: async () => ({ model, ...(session.reverted && { revert: { messageID: session.reverted } }) }),
      context: async () => messages,
      switchModel: note("model"),
      command: note("command"),
      compact: async (input) => {
        did.push(["compact", input])

        return {}
      },
      prompt: note("prompt"),
    },
  }

  return { ctx, did }
}

describe("the chat of OpenCode", () => {
  it("reports its commands and its skills, and an effort only when the model has it", async () => {
    const { commands = [], model, variants } = await factsOf(host([answer("a", 90)]).ctx, { session: "ses_1" })
    assert.deepStrictEqual(
      commands.filter(({ terminal }) => !terminal),
      [
        { name: "compact", description: "Compact the conversation", terminal: false },
        { name: "init", description: "Write the rules", terminal: false },
        { name: "release", description: "Release it", terminal: false },
      ],
    )
    assert.deepInclude(commands, { name: "models", description: "", terminal: true })
    assert.deepStrictEqual(model, { providerId: "zai", id: "glm-5.4", variant: "high" })
    assert.deepStrictEqual(variants, [{ providerId: "zai", id: "glm-5.4", name: "GLM-5.4", variants: ["low", "high"] }])
    assert.isNull((await factsOf(host([], { variant: "default" }).ctx, { session: "ses_1" })).model?.variant)
  })

  it("reports the model of the home screen after /new, and no context", async () => {
    const { model, usage } = await factsOf(host([answer("a", 90)]).ctx, { model: { providerID: "zai", id: "glm-5.4" } })
    assert.deepStrictEqual([model, usage], [{ providerId: "zai", id: "glm-5.4", variant: null }, null])
  })

  it("counts the context as OpenCode's own clients do: after the last compaction and before a revert", async () => {
    const tokens = async (messages: ReadonlyArray<Message>, reverted?: string) =>
      (await factsOf(host(messages, reverted === undefined ? {} : { reverted }).ctx, { session: "ses_1" })).usage
        ?.window.measured

    assert.strictEqual(await tokens([answer("a", 90), answer("b", 190)]), 200)
    assert.strictEqual(await tokens([answer("a", 90), answer("b", 190)], "b"), 100)
    assert.isUndefined(await tokens([answer("a", 90), compaction]))
    assert.strictEqual(await tokens([answer("a", 90), compaction, answer("b", 40)]), 50)
  })

  it("sums what the turn that ended used, and names a cost only when OpenCode does", () => {
    const person: Message = { id: "u", type: "user" }

    const step: Message = {
      id: "s",
      type: "assistant",
      tokens: { input: 7157, output: 1200, reasoning: 0, cache: { read: 64, write: 0 } },
    }

    assert.deepStrictEqual(turnOf([answer("a", 90), person, step, step]), { written: 2400, cached: 128 })
    assert.deepStrictEqual(turnOf([person, { ...step, cost: 0.5 }]), { written: 1200, cached: 64, cost: 0.5 })
    assert.deepStrictEqual(turnOf([person, step, { ...step, id: "t" }], "s"), { written: 1200, cached: 64 })
    assert.isUndefined(turnOf([person]))
  })

  it("runs a command with OpenCode's own calls, after the running work", async () => {
    const { ctx, did } = host([])

    for (const [name, text] of [
      ["compact", ""],
      ["init", "now"],
      ["release", "today"],
    ] as const)
      await runCommand(ctx, "ses_1", { name, text })

    assert.deepStrictEqual(did, [
      ["compact", { sessionID: "ses_1", delivery: "queue" }],
      ["command", { sessionID: "ses_1", name: "init", text: "now", delivery: "queue" }],
      ["prompt", { sessionID: "ses_1", text: "@release today", skills: [{ id: "release" }], delivery: "queue" }],
    ])
    const refused = await runCommand(ctx, "ses_1", { name: "compact", text: "the plan" }).catch(String)
    assert.match(String(refused), /no text after/)
  })

  it("switches only to a model and an effort that OpenCode lists", async () => {
    const { ctx, did } = host([])

    const to = (model: { readonly providerId: string; readonly id: string } | null, variant: string | null) =>
      switchModel(ctx, "ses_1", { model, variant }).then(() => "done", String)

    assert.strictEqual(await to(null, "low"), "done")
    assert.strictEqual(await to({ providerId: "zai", id: "glm-5.4" }, null), "done")
    assert.match(await to({ providerId: "zai", id: "nope" }, null), /no model nope/)
    assert.match(await to(null, "max"), /glm-5.4 has no effort max/)
    assert.deepStrictEqual(did, [
      ["model", { sessionID: "ses_1", model: { providerID: "zai", id: "glm-5.4", variant: "low" } }],
      ["model", { sessionID: "ses_1", model: { providerID: "zai", id: "glm-5.4" } }],
    ])
  })
})
