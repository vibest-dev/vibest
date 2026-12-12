import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { catalog } from "@vibest/a2ui/catalog"
import { compile } from "@vibest/a2ui/compile"
import { COMPONENTS, FUNCTIONS } from "@vibest/a2ui/components"
import { skill } from "@vibest/a2ui/skill"

const packageDir = path.dirname(import.meta.dirname)
const cardsDir = path.join(packageDir, "cards")
const card = (name: string) => fs.readFileSync(path.join(cardsDir, name), "utf8")

const names = (text: string, from: string, until: string) =>
  [...(text.split(from)[1]?.split(until)[0] ?? "").matchAll(/^• (\w+)\(/gm)].map((match) => match[1] ?? "")

describe("a2ui", () => {
  it("compiles every example card and returns the compiler's error for the one that uses a component outside the set", () => {
    for (const name of fs.readdirSync(cardsDir)) {
      const compiled = compile(card(name))

      if (name.endsWith("rejected.a2ui")) assert.include("error" in compiled ? compiled.error : "", "Carousel")
      else assert.isTrue("messages" in compiled, `${name}: ${"error" in compiled ? compiled.error : ""}`)
    }
  })

  it("refuses an exit that is not a reply carrying the text sent to the agent", () => {
    const compiled = compile('root = Button(Text("Go"), action=Event("go"))')

    assert.include("error" in compiled ? compiled.error : "", 'Event("reply", userMessage=...)')
  })

  it("keeps skills/a2ui/SKILL.md as the generator writes it (pnpm exec turbo run codegen)", () => {
    const example = card("1-decision.a2ui")
    const written = skill(example)

    assert.strictEqual(fs.readFileSync(path.resolve(packageDir, "../../skills/a2ui/SKILL.md"), "utf8"), written)
    assert.include(catalog.instructions ?? "", '"component": "List"')
    assert.notInclude(written, '"component": "List"')
    assert.notInclude(written, '"component": "Image"')

    const components = names(written, "## Positional Component Signatures", "## Positional Function Signatures")
    const functions = names(written, "## Positional Function Signatures", "### Examples")
    assert.deepEqual([...components].sort(), [...COMPONENTS].sort())
    assert.deepEqual([...functions].sort(), [...FUNCTIONS].sort())

    const blocks = [...written.matchAll(/<a2ui>\n([\s\S]*?)\n<\/a2ui>/g)]

    assert.isAbove(blocks.length, 0)

    for (const block of blocks) {
      const compiled = compile(block[0])
      assert.isTrue("messages" in compiled, "error" in compiled ? compiled.error : "")
    }
  })

  it("keeps the attention skill as the workflow and points at a2ui for the ui", () => {
    const attention = fs.readFileSync(path.resolve(packageDir, "../../skills/attention/SKILL.md"), "utf8")

    assert.include(attention, "vibest skill get a2ui")
    assert.notInclude(attention, "Positional Component Signatures")
  })
})
