import { describe, expect, it } from "vitest"

import { firstPage, withNewer, withOlder } from "../src/transcript.ts"

const page = (
  messages: ReadonlyArray<{ id: string; role: "user" | "assistant"; text: string }>,
  cursor: { before?: string; after?: string },
  replaced = false,
) => ({
  messages: messages.map((message) => ({
    id: message.id,
    role: message.role,
    metadata: { harness: "pi" },
    parts: [{ type: "text" as const, text: message.text }],
  })),
  cursor: { before: cursor.before ?? null, after: cursor.after ?? null },
  replaced,
})

describe("transcript pages", () => {
  it("drops an echo once the matching user text arrives", () => {
    const first = firstPage(page([{ id: "m1", role: "user", text: "hello" }], { after: "a1" }), ["hello"])

    expect(first.echoes).toEqual([])
    expect(first.messages).toHaveLength(1)
  })

  it("prepends older messages and appends newer ones", () => {
    const first = firstPage(page([{ id: "m2", role: "assistant", text: "later" }], { before: "b1", after: "a1" }))
    const older = withOlder(first, page([{ id: "m1", role: "user", text: "earlier" }], { before: "b0" }))
    const newer = withNewer(older, page([{ id: "m3", role: "assistant", text: "newest" }], { after: "a2" }))

    expect(newer.messages.map((message) => message.id)).toEqual(["m1", "m2", "m3"])
    expect(newer.before).toBe("b0")
    expect(newer.after).toBe("a2")
  })
})
