import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { compile } from "@vibest/a2ui/compile"
import { COMPONENTS } from "@vibest/a2ui/components"

const packageDir = path.dirname(import.meta.dirname)
const cardsDir = path.join(packageDir, "cards")
const card = (name: string) => fs.readFileSync(path.join(cardsDir, name), "utf8")
const a2uiSkill = () => fs.readFileSync(require.resolve("@vibest/skills/a2ui/SKILL.md"), "utf8")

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

  it("compiles the example in skills/a2ui/SKILL.md", () => {
    const blocks = [...a2uiSkill().matchAll(/```\n([\s\S]*?)\n```/g)]

    assert.isAbove(blocks.length, 0)

    for (const block of blocks) {
      const compiled = compile(block[1] ?? "")
      assert.isTrue("messages" in compiled, "error" in compiled ? compiled.error : "")
    }
  })

  it("names every part in COMPONENTS in skills/a2ui/SKILL.md", () => {
    const skill = a2uiSkill()

    for (const name of COMPONENTS) assert.include(skill, `${name}(`)
  })

  it("keeps the attention skill as the workflow and points at a2ui for the ui", () => {
    const attention = fs.readFileSync(require.resolve("@vibest/skills/attention/SKILL.md"), "utf8")

    assert.include(attention, "vibest skill get a2ui")
    assert.notInclude(attention, "Positional Component Signatures")
  })
})
