import { describe, expect, it } from "vitest"

import { firstPage, rowsOf, withNewer, withOlder } from "../src/transcript.ts"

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
  turns: [],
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

  it("shows an edit step as the row of the file it changed", () => {
    const step = {
      type: "dynamic-tool" as const,
      toolName: "Edit",
      toolCallId: "t1",
      input: {},
      state: "output-available" as const,
      output: "",
      callProviderMetadata: { vibest: { ref: "c1:4", size: 80, title: "src/a.ts", kind: "edit" as const } },
    }

    const edit = {
      type: "data-vibest-edit" as const,
      data: { toolCallId: "t1", path: "src/a.ts", added: 1, removed: 1 },
    }

    expect(rowsOf([{ type: "text", text: "Fixing it." }, step, edit])).toEqual([
      { part: { type: "text", text: "Fixing it." } },
      { part: edit, opens: "c1:4" },
    ])
  })
})
