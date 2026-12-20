import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { computed, encode, FOLDER, fixtures } from "../script/fixtures.ts"

describe("shared fixtures", () => {
  for (const [name, fixture] of Object.entries(fixtures())) {
    it(`fixtures/${name}.json holds what this code computes (bun script/fixtures.ts rewrites it)`, () => {
      expect(fs.readFileSync(path.join(FOLDER, `${name}.json`), "utf8")).toBe(encode(computed(fixture)))
    })
  }

  it("has no fixture file without its scenario", () => {
    expect(fs.readdirSync(FOLDER).sort()).toEqual(
      Object.keys(fixtures())
        .map((name) => `${name}.json`)
        .sort(),
    )
  })
})
