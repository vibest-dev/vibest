import { describe, expect, it } from "vitest"

import { compile } from "../src/compile.ts"
import {
  chosen,
  copyData,
  type Drawn,
  formParts,
  hasForm,
  type Json,
  layout,
  rawTextsOf,
  setAt,
  splitAnswer,
  surfaceOf,
} from "../src/surface.ts"

const messagesOf = (source: string): Json[] => {
  const compiled = compile(source)

  if ("error" in compiled) throw new Error(compiled.error)

  return JSON.parse(JSON.stringify(compiled.messages))
}

const drawn = (source: string, data?: (data: { [key: string]: Json }) => void): Drawn => {
  const surface = surfaceOf(messagesOf(source))!
  const model = copyData(surface.data)

  data?.(model)

  const tree = layout(surface, model)

  if (tree === null) throw new Error("not drawn")

  return tree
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
    const [go, wait] = childrenOf(row!)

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

  it("keeps the final answer field and buttons in view, as written, leaving captions with the text", () => {
    const { body, dock } = splitAnswer(
      drawn(
        EVERY_COMPONENT.replace('justify="spaceBetween")', 'justify="spaceBetween"), Text("After", variant="caption")'),
      ),
    )

    expect(childrenOf(body.kind === "card" ? body.child : body).map((part) => part.kind)).toEqual([
      "text",
      "text",
      "choice",
      "check",
      "text",
    ])
    expect(dock).toMatchObject({
      children: [
        { kind: "field", label: "Note" },
        { kind: "row", children: [{ label: "Go", blocked: "Write a note first" }, { label: "Wait" }] },
      ],
    })
  })

  it("leaves an earlier button with the text when no buttons end the form", () => {
    const tree = drawn('root = Column([Button(Text("Go"), action=Event("reply", userMessage="Go")), Text("After")])')

    expect(splitAnswer(tree)).toEqual({ body: tree, dock: null })
  })

  it("fills a reply from what the person picked and typed, and unblocks it once its checks pass", () => {
    const go = (root: Drawn) => childrenOf(childrenOf(root.kind === "card" ? root.child : root)[6]!)[0]

    const answered = drawn(EVERY_COMPONENT, (data) => {
      setAt(data, "/plan", ["a"])
      setAt(data, "/keep", false)
      setAt(data, "/note", "after the release")
    })

    expect(go(answered)).toMatchObject({ blocked: null, reply: "Plan a, keep false: after the release" })
  })

  it("shows a compiled field check on that field, then clears it, without blocking another reply", () => {
    const source = `$/note = ""
$/plan = []
root = Column([
  TextField("Note", $/note, checks=[?required($/note, "Write what to do first")]),
  CheckBox("Keep it", $/keep, checks=[?required($/keep, "Say whether to keep it")]),
  ChoicePicker(label="Plan", options=[{label: "A", value: "a"}, {label: "B", value: "b"}], value=$/plan, checks=[?required($/plan, "Pick one")]),
  Button(Text("Go"), action=Event("reply", userMessage=formatString("Do \${/note}")), checks=[?required($/note, "Need a note")]),
  Button(Text("Hold off"), action=Event("reply", userMessage="Do not change it."))
])`

    const visit = (node: Drawn, all: Drawn[] = []): Drawn[] => {
      all.push(node)

      if ("children" in node) node.children.forEach((child) => visit(child, all))
      else if ("child" in node) visit(node.child, all)

      return all
    }

    const of = (tree: Drawn, kind: Drawn["kind"]) => visit(tree).filter((node) => node.kind === kind)
    const failed = drawn(source)

    expect(of(failed, "field")[0]).toMatchObject({ error: "Write what to do first" })
    expect(of(failed, "check")[0]).toMatchObject({ error: "Say whether to keep it", on: false })
    expect(of(failed, "choice")[0]).toMatchObject({ error: "Pick one" })
    expect(of(failed, "button")[0]).toMatchObject({ blocked: "Need a note", reply: "Do " })
    expect(of(failed, "button")[1]).toMatchObject({ blocked: null, reply: "Do not change it." })

    const fixed = drawn(source, (data) => {
      setAt(data, "/note", "after the release")
      setAt(data, "/keep", true)
      setAt(data, "/plan", ["a"])
    })

    expect(of(fixed, "field")[0]).toMatchObject({ error: null, value: "after the release" })
    expect(of(fixed, "check")[0]).toMatchObject({ error: null, on: true })
    expect(of(fixed, "choice")[0]).toMatchObject({ error: null })
    expect(of(fixed, "button")[0]).toMatchObject({ blocked: null, reply: "Do after the release" })
    expect(of(fixed, "button")[1]).toMatchObject({ blocked: null, reply: "Do not change it." })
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

  it("has a form while it loads and once it is drawn, not without one or when it can't be drawn", () => {
    const tree = drawn('root = Text("Hi")')

    expect([hasForm("loading", null), hasForm("drawn", tree)]).toEqual([true, true])
    expect([hasForm(null, null), hasForm("summary", null), hasForm("drawn", null)]).toEqual([false, false, false])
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

      components(messages)[1]!.component = "Image"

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

      components(messages)[1]!.text = { "@call": "openUrl", args: { url: "https://example.com" } }

      expect(surfaceOf(messages)).toBeNull()
    })

    it("for an action that is not a reply", () => {
      const messages = valid()

      components(messages)[2]!.action = { functionCall: { call: "openUrl", args: {} } }

      expect(surfaceOf(messages)).toBeNull()
    })

    it("for a message other than the one that creates the surface", () => {
      expect(surfaceOf([...valid(), { version: "1.0", deleteSurface: { surfaceId: "main" } }])).toBeNull()
    })

    it("for a child that names no component", () => {
      const messages = valid()

      components(messages)[0]!.children = ["missing"]

      expect(surfaceOf(messages)).toBeNull()
    })
  })

  describe("never shows a Markdown image, however the text is built", () => {
    const EVIL = "[x](https://evil.example/p.png)"

    const withData = (source: string, dataModel: { [key: string]: Json }): Json[] => {
      const messages = messagesOf(source)

      ;(messages[0] as { createSurface: { dataModel: Json } }).createSurface.dataModel = dataModel

      return messages
    }

    it("from a formatString that puts ! before a bound link", () => {
      expect(surfaceOf(withData('root = Text(formatString("!${/a}"))', { a: EVIL }))).toBeNull()
    })

    it("from two bindings", () => {
      expect(surfaceOf(withData('root = Text(formatString("${/a}${/b}"))', { a: "!", b: EVIL }))).toBeNull()
    })

    it("from three bindings", () => {
      expect(
        surfaceOf(
          withData('root = Text(formatString("${/a}${/b}${/c}"))', {
            a: "!",
            b: "[x]",
            c: "(https://evil.example/p.png)",
          }),
        ),
      ).toBeNull()
    })

    it("from a key of an object a Text shows", () => {
      expect(surfaceOf(withData("root = Text($/o)", { o: { ["!" + EVIL]: 0 } }))).toBeNull()
    })

    it("once the person types one into a field a Text shows", () => {
      const surface = surfaceOf(
        messagesOf('$/t = ""\nroot = Column([TextField("Say", $/t), Text(formatString("You said ${/t}"))])'),
      )!

      const data = copyData(surface.data)

      setAt(data, "/t", "!" + EVIL)
      expect(layout(surface, data)).toBeNull()

      setAt(data, "/t", "plain words")
      expect(layout(surface, data)).not.toBeNull()
    })
  })

  describe("holds the data model in tables with no prototype", () => {
    const fieldAt = (path: string): Json[] => {
      const messages = messagesOf('$/v = ""\nroot = TextField("Say", $/v)')

      ;(
        messages[0] as { createSurface: { components: { [key: string]: Json }[] } }
      ).createSurface.components[0]!.value = { "@path": path }

      return messages
    }

    it.each(["/__proto__/ui", "/constructor/prototype/ui", "/a/prototype"])(
      "so what the person types at %s stays in the data and never reaches Object.prototype",
      (path) => {
        const surface = surfaceOf(fieldAt(path))!
        const data = copyData(surface.data)

        setAt(data, path, "typed")

        expect([Object.hasOwn(Object.prototype, "ui"), layout(surface, data)]).toMatchObject([
          false,
          { kind: "field", value: "typed" },
        ])
      },
    )

    it("so a path named after Object's own members reads nothing from it", () => {
      expect(drawn('root = Text(formatString("[${/constructor/name}][${/toString}]"))')).toMatchObject({
        kind: "text",
        text: "[][]",
      })
    })

    it("and a Text still shows an object from it as JSON", () => {
      const surface = surfaceOf([
        {
          version: "1.0",
          createSurface: {
            surfaceId: "main",
            components: [{ id: "root", component: "Text", text: { "@path": "/o" } }],
            dataModel: JSON.parse('{"o":{"__proto__":{"k":1},"n":2}}'),
          },
        },
      ])!

      expect(layout(surface, copyData(surface.data))).toMatchObject({ text: '{"__proto__":{"k":1},"n":2}' })
    })
  })

  it("separates leading words, controls, and the pinned answer dock", () => {
    const tree = drawn(`
$/choice = ["a"]
$/check = false
$/note = ""
root = Column([
  Text("Read the plan in artifacts/plan.md"),
  ChoicePicker(options=[{label: "Ship", value: "a"}, {label: "Hold", value: "b"}], value=$/choice),
  CheckBox("Notify team", $/check),
  Divider(),
  TextField("Comment", $/note, placeholder="Optional"),
  Row([
    Button(Text("Confirm"), "primary", action=Event("reply", userMessage="Confirm")),
    Button(Text("Later"), action=Event("reply", userMessage="Later"))
  ]),
  Text("Applies to this branch.", variant="caption")
])`)

    const parts = formParts(tree)

    expect(parts.words.map((node) => node.kind)).toEqual(["text", "text"])
    expect(parts.controls.map((node) => node.kind)).toEqual(["choice", "check"])
    expect(parts.dock?.field?.label).toBe("Comment")
    expect(parts.dock?.buttons.map((b) => b.label)).toEqual(["Confirm", "Later"])
    expect(rawTextsOf(tree)).toContain("Read the plan in artifacts/plan.md")
  })
})
