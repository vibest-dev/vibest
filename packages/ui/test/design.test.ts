import fs from "node:fs"
import path from "node:path"

import { expect, it } from "vitest"

import { render, tokens } from "../script/design.ts"

const ROOT = path.join(import.meta.dirname, "../../..")
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8")

it.each(render(read("DESIGN.md")))(
  "%s holds the values of DESIGN.md (pnpm --filter @vibest/ui design rewrites it)",
  (file, text) => {
    expect(read(file)).toBe(text)
  },
)

it("the table of text sizes in DESIGN.md has every style with its values, and no other", () => {
  const design = read("DESIGN.md")
  const rows = design.matchAll(/^\| \w[\w ]*\| `(\w+)` *\| (\d+) \/ (\d+) *\| (\d+) /gm)
  const written = new Set([...rows].map(([, name, size, line, weight]) => `${name} ${size}px ${line}px ${weight}`))

  const styles = [...tokens(design).values()].filter(({ path }) => path[0] === "typography")

  const held = styles.map(
    ({ path, fields }) => `${path[1]} ${fields.fontSize} ${fields.lineHeight} ${fields.fontWeight}`,
  )

  expect([...written].toSorted()).toStrictEqual(held.toSorted())
})
