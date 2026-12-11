import { compile } from "@vibest/a2ui/compile"
import { describe, expect, it } from "vitest"

import { chosen, type Drawn, type Json, layout, setAt, surfaceOf } from "./attention-ui.ts"

const messagesOf = (source: string): Json[] => {
  const compiled = compile(source)

  if ("error" in compiled) throw new Error(compiled.error)

  return JSON.parse(JSON.stringify(compiled.messages))
}

const drawn = (source: string, data?: (data: { [key: string]: Json }) => void): Drawn => {
  const surface = surfaceOf(messagesOf(source))
  const model: { [key: string]: Json } = JSON.parse(JSON.stringify(surface.data))

  data?.(model)

  return layout(surface, model)
}

const childrenOf = (node: Drawn): readonly Drawn[] => ("children" in node ? node.children : [])

const EVERY_COMPONENT = `$/plan = ["b"]
$/keep = true
$/note = ""
root = Card(Column([
  Text("**Pick** a plan"),
  Text("Small print", variant="caption"),
  ChoicePicker(options=[{label: "Plan A", value: "a"}, {label: "Plan B", value: "b"}], value=$/plan),
  CheckBox("Keep the old table", $/keep),
  Divider(),
  TextField("Note", $/note, placeholder="Why", weight=1),
  Row([
    Button(Text("Go"), "primary", action=Event("reply", userMessage=formatString("Plan \${/plan}, keep \${/keep}: \${/note}")), checks=[?required($/note, "Write a note first")]),
    Button(Text("Wait"), action=Event("reply", userMessage="Wait."))
  ], align="end", justify="spaceBetween")
]))`

describe("attention ui", () => {
  it("draws every component of the set from the compiled messages", () => {
    const root = drawn(EVERY_COMPONENT)

    expect(root.kind).toBe("card")

    const column = root.kind === "card" ? root.child : root
    const [bold, caption, choice, check, divider, field, row] = childrenOf(column)
    const [go, wait] = childrenOf(row)

    expect(column.kind).toBe("column")
    expect(bold).toMatchObject({ kind: "text", caption: false, text: "**Pick** a plan" })
    expect(caption).toMatchObject({ kind: "text", caption: true, text: "Small print" })
    expect(choice).toMatchObject({
      kind: "choice",
      many: false,
      path: "/plan",
      options: [
        { label: "Plan A", value: "a", on: false },
        { label: "Plan B", value: "b", on: true },
      ],
    })
    expect(check).toMatchObject({ kind: "check", label: "Keep the old table", on: true, path: "/keep" })
    expect(divider).toEqual({ kind: "divider" })
    expect(field).toMatchObject({
      kind: "field",
      label: "Note",
      long: false,
      value: "",
      placeholder: "Why",
      path: "/note",
      grow: true,
    })
    expect(row).toMatchObject({ kind: "row", align: "end", justify: "spaceBetween" })
    expect(go).toMatchObject({ kind: "button", label: "Go", primary: true, blocked: "Write a note first" })
    expect(wait).toMatchObject({ kind: "button", label: "Wait", primary: false, blocked: null, reply: "Wait." })
  })

  it("fills a reply from what the person picked and typed, and unblocks it once its checks pass", () => {
    const go = (root: Drawn) => childrenOf(childrenOf(root.kind === "card" ? root.child : root)[6])[0]

    const answered = drawn(EVERY_COMPONENT, (data) => {
      setAt(data, "/plan", ["a"])
      setAt(data, "/keep", false)
      setAt(data, "/note", "after the release")
    })

    expect(go(answered)).toMatchObject({ blocked: null, reply: "Plan a, keep false: after the release" })
  })

  it("picks one choice in a single picker and toggles choices in a multiple one", () => {
    const single = drawn(
      '$/p = ["a"]\nroot = ChoicePicker(options=[{label: "A", value: "a"}, {label: "B", value: "b"}], value=$/p)',
    )

    const many = drawn(
      '$/p = ["a"]\nroot = ChoicePicker(options=[{label: "A", value: "a"}, {label: "B", value: "b"}], value=$/p, variant="multipleSelection", displayStyle="chips")',
    )

    expect(single.kind === "choice" && [chosen(single, "b"), chosen(single, "a")]).toEqual([["b"], ["a"]])
    expect(many).toMatchObject({ many: true, chips: true })
    expect(many.kind === "choice" && [chosen(many, "b"), chosen(many, "a")]).toEqual([["a", "b"], []])
  })

  it("draws a long text field", () => {
    expect(drawn('$/c = "draft"\nroot = TextField("Comments", $/c, variant="longText")')).toMatchObject({
      kind: "field",
      long: true,
      value: "draft",
    })
  })

  describe("shows the summary instead", () => {
    const valid = () =>
      messagesOf('root = Column([Text("Hi"), Button(Text("Ok"), action=Event("reply", userMessage="Ok."))])')

    const components = (messages: Json[]): { [key: string]: Json }[] =>
      (messages[0] as { createSurface: { components: { [key: string]: Json }[] } }).createSurface.components

    it("draws the valid card these refusals start from", () => {
      expect(surfaceOf(valid())).not.toBeNull()
    })

    it("for a component outside the set", () => {
      const messages = valid()

      components(messages)[1].component = "Image"

      expect(surfaceOf(messages)).toBeNull()
    })

    it("for a remote image in a Text", () => {
      expect(surfaceOf(messagesOf('root = Text("See ![chart](https://example.com/chart.png)")'))).toBeNull()
    })

    it("for an image a Text would show from the data model", () => {
      expect(surfaceOf(messagesOf('$/t = "![x](https://example.com/x.png)"\nroot = Text($/t)'))).toBeNull()
    })

    it("for a function outside the set", () => {
      const messages = valid()

      components(messages)[1].text = { "@call": "openUrl", args: { url: "https://example.com" } }

      expect(surfaceOf(messages)).toBeNull()
    })

    it("for an action that is not a reply", () => {
      const messages = valid()

      components(messages)[2].action = { functionCall: { call: "openUrl", args: {} } }

      expect(surfaceOf(messages)).toBeNull()
    })

    it("for a message other than the one that creates the surface", () => {
      expect(surfaceOf([...valid(), { version: "1.0", deleteSurface: { surfaceId: "main" } }])).toBeNull()
    })

    it("for a child that names no component", () => {
      const messages = valid()

      components(messages)[0].children = ["missing"]

      expect(surfaceOf(messages)).toBeNull()
    })
  })
})
