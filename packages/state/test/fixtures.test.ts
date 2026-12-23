import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { files, FOLDER } from "../script/fixtures.ts"

describe("shared fixtures", () => {
  for (const [name, text] of files()) {
    it(`fixtures/${name} holds what this code computes (bun script/fixtures.ts rewrites it)`, () => {
      expect(fs.readFileSync(path.join(FOLDER, name), "utf8")).toBe(text)
    })
  }

  it("has no fixture file without its scenario or cases", () => {
    const written = fs.readdirSync(FOLDER, { recursive: true, encoding: "utf8" })

    expect(written.filter((name) => name.endsWith(".json")).sort()).toEqual([...files().keys()].sort())
  })
})
