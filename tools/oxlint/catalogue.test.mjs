import fs from "node:fs"
import path from "node:path"
import url from "node:url"

import { describe, expect, it } from "vitest"

import plugin from "./index.mjs"

const readme = fs.readFileSync(new URL("./README.md", import.meta.url), "utf8")

const header = readme.indexOf("\n| Rule")

const lines = readme
  .slice(header)
  .split("\n")
  .filter((line) => line.startsWith("|"))

const data = lines.filter((line) => (line.split("|")[1] ?? "").trim().startsWith("`vibest/"))

const rows = data.map((line) => {
  const cells = line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim())

  const id = cells[0].replaceAll("`", "")

  return { id, group: cells[1], rule: id.slice("vibest/".length), cells }
})

describe("catalogue", () => {
  it("names each registered rule and no other", () => {
    expect(header).toBeGreaterThanOrEqual(0)
    expect(rows.map((row) => row.rule).toSorted()).toEqual(Object.keys(plugin.rules).toSorted())
    expect(new Set(rows.map((row) => row.rule)).size).toBe(rows.length)

    for (const row of rows) {
      expect(row.cells).toHaveLength(6)
      expect(row.id.startsWith("vibest/")).toBe(true)
      expect(row.cells.slice(2).every((cell) => cell.length > 0)).toBe(true)
      const file = path.join(url.fileURLToPath(new URL("./", import.meta.url)), row.group, `${row.rule}.mjs`)
      expect(fs.existsSync(file)).toBe(true)
    }
  })
})
