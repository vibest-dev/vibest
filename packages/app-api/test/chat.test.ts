import { Transcript } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import { decisionsOn, offersIn, questionsOf } from "../src/asks.ts"
import { fillOf, modelSetting, refusalOf, settingsOf, tooLarge } from "../src/chat.ts"
import { commandsOf, modelsOf } from "../src/demo-stories.ts"
import { EMPTY, joined } from "../src/draft.ts"
import { pictureIn } from "../src/pictures.ts"

const files = [{ name: "a.png", mediaType: "image/png", url: null, content: new Uint8Array(4) }]

describe("the field of the chat", () => {
  it("refuses a command of the terminal, and no other text", () => {
    const refused = (text: string) => refusalOf(text, commandsOf("claude"))

    expect(refused("/login")).toBe("/login works only in the agent's terminal.")
    expect([refused("/review the\ntests"), refused("/usr/bin/env is missing"), refused("login")]).toEqual([
      null,
      null,
      null,
    ])
  })

  it("offers the models with the effort of the one in use, and only says them where they cannot change", () => {
    const model = { providerId: "zai", id: "glm-5.4", variant: null }

    const offered = (switches: "session" | null) =>
      settingsOf(model, modelsOf("opencode"), switches).map(({ label, value, options }) => [
        label,
        value,
        options.length,
      ])

    expect(offered("session")).toEqual([
      ["Model", "GLM 5.4", 11],
      ["Effort", null, 3],
    ])
    expect(offered(null)).toEqual([["Model", "glm-5.4", 0]])
    expect(settingsOf(null, modelsOf("grok"), null)).toEqual([])
    expect(
      modelSetting({ providerId: "local", id: "local" }, [
        { modelId: "local", name: "Local", default: true, provider: "local" },
        { modelId: "local-large", name: "Local Large", default: false, provider: "local" },
      ]).options.map(({ label }) => label),
    ).toEqual(["Local", "Local Large"])
  })

  it("puts a message that comes back before what was typed since", () => {
    const unsent = { text: "First", files, requestId: "app-1" }

    expect(joined(unsent, { text: "Then", files: [] })).toStrictEqual({ text: "First\n\nThen", files })
    expect(joined(unsent, EMPTY)).toBe(unsent)
    expect([Transcript.mediaTypeOf("a.b.PNG"), Transcript.mediaTypeOf("notes")]).toEqual([
      "image/png",
      "application/octet-stream",
    ])
  })

  it("knows how full the context is, and which files are too large", () => {
    expect(fillOf({ window: { measured: 50_000, limit: 200_000 } })?.percent).toBe(25)
    expect(fillOf(null)).toBeNull()
    const window = { measured: 84_000, limit: 200_000 }
    expect(fillOf({ window })?.lines).toEqual(["42% of 200k used"])
    expect(fillOf({ window, turn: { written: 3150, cached: 88_000, cost: 0.123 } })?.lines).toEqual([
      "42% of 200k used",
      "Last turn: 3.1k written, 88k from cache",
      "Cost: $0.12",
    ])
    expect(tooLarge(files)).toBeNull()
    expect(tooLarge([{ ...files[0]!, content: new Uint8Array(26 * 1024 * 1024) }])).toContain("25 MB")
  })
})

describe("what an agent asks", () => {
  it("offers yes, always where the harness has it, and no with the person's own words", () => {
    const permission = { id: "p", action: "command", title: "", detail: "ls", facts: [], always: null }
    const labels = (always: string | null) => decisionsOn({ ...permission, always }).map(({ label }) => label)
    const [, no] = decisionsOn(permission)

    expect(labels(null)).toEqual(["Yes", "No"])
    expect(labels("Yes, and accept edits")).toEqual(["Yes", "Yes, and accept edits", "No"])
    expect(no?.answer("Not here")).toEqual({
      type: "permission",
      reply: { decision: "reject", message: "Not here" },
    })
  })

  it("takes the words for a plan where its form has a field for them", () => {
    const form = {
      id: "f",
      title: "Plan",
      metadata: { kind: "plan" },
      facts: [],
      fields: [
        {
          key: "choice",
          type: "string" as const,
          default: "allow",
          options: [
            { value: "allow", label: "Yes" },
            { value: "deny", label: "No, keep planning" },
          ],
        },
        { key: "message", type: "string" as const, when: [{ key: "choice", op: "eq" as const, value: "deny" }] },
      ],
    }

    const offers = offersIn(form)

    expect(questionsOf(form).map(({ key }) => key)).toEqual(["choice"])
    expect(offers.map(({ narrowest, takesWords }) => [narrowest, takesWords])).toEqual([
      [true, false],
      [false, true],
    ])
    expect(offers[1]?.answer("Smaller steps")).toEqual({
      type: "form",
      reply: { answer: { choice: "deny", message: "Smaller steps" } },
    })
  })
})

describe("a picture named in an answer", () => {
  it("is one of the agent's folder, by any path that leads there", () => {
    const inShop = (address: string) => pictureIn("/work/shop", address)

    expect(inShop("artifacts/cart.png")).toBe("artifacts/cart.png")
    expect(inShop("./artifacts/../a%20b.JPG")).toBe("a b.JPG")
    expect(inShop("/work/shop/time.svg")).toBe("time.svg")
    expect(inShop("file:///work/shop/time.webp")).toBe("time.webp")

    for (const other of ["../other/a.png", "/work/shopping/a.png", "https://example.com/a.png", "notes.md"])
      expect(inShop(other)).toBeNull()
  })
})
