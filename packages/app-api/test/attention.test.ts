import { compile } from "@vibest/a2ui/compile"
import { describe, expect, it } from "vitest"

import { quickReplies } from "../src/attention.ts"

const compiled = (source: string) => {
  const result = compile(source)

  if ("error" in result) throw new Error(result.error)

  return { type: "a2ui" as const, messages: result.messages }
}

describe("quick replies", () => {
  it("reads each reply button with its label and message, and marks destructive ones risky", () => {
    const ui = compiled(`<a2ui>
q = Text("Merge?")
yes = Button(Text("Approve"), action=Event("reply", userMessage="Approved"))
drop = Button(Text("Delete the draft"), action=Event("reply", userMessage="Delete it"))
root = Column([q, Row([yes, drop])])
</a2ui>`)

    expect(quickReplies(ui)).toEqual([
      { label: "Approve", message: "Approved", risky: false },
      { label: "Delete the draft", message: "Delete it", risky: true },
    ])
  })

  it("skips a button whose answer is built from a field", () => {
    const ui = compiled(`<a2ui>
name = TextField("Name", value=$name)
go = Button(Text("Send"), action=Event("reply", userMessage=formatString("Call it ${"$"}{name}")))
root = Column([name, go])
</a2ui>`)

    expect(quickReplies(ui)).toEqual([])
  })
})
