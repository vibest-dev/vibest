import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { compile } from "@vibest/a2ui/compile"
import { skill } from "@vibest/a2ui/skill"

const packageDir = path.dirname(import.meta.dirname)
const cardsDir = path.join(packageDir, "cards")
const card = (name: string) => fs.readFileSync(path.join(cardsDir, name), "utf8")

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

  it("keeps skills/attention/SKILL.md as the generator writes it (pnpm exec turbo run codegen)", () => {
    assert.strictEqual(
      fs.readFileSync(path.resolve(packageDir, "../../skills/attention/SKILL.md"), "utf8"),
      skill(card("1-decision.a2ui")),
    )
  })
})
