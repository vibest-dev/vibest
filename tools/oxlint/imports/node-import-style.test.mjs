import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("node-import-style", () => {
  it("accepts default imports under their canonical names, and type-only imports", () => {
    expect(
      oxlintFindings(`import childProcess from "node:child_process"
import fs from "node:fs"
import fsPromises from "node:fs/promises"
import type { Stats } from "node:fs"
import { type Dirent } from "node:fs"
export type { Stats } from "node:fs"
export { type Stats as FsStats } from "node:fs"
export const all = [childProcess, fs, fsPromises]
export type Used = [Stats, Dirent]
`),
    ).toEqual([])
  })

  it("rejects named and namespace imports", () => {
    expect(
      oxlintFindings(`import { readFileSync } from "node:fs"
import * as path from "node:path"
export const all = [readFileSync, path]
`),
    ).toEqual(["1 vibest(node-import-style)", "2 vibest(node-import-style)"])
  })

  it("rejects ad-hoc names, and the short name for a subpath when its parent is imported too", () => {
    expect(
      oxlintFindings(`import nodePath from "node:path"
import fs from "node:fs"
import fsp from "node:fs/promises"
export const all = [nodePath, fs, fsp]
`),
    ).toEqual(["1 vibest(node-import-style)", "3 vibest(node-import-style)"])
  })

  it("rejects re-exports from builtins", () => {
    expect(
      oxlintFindings(`export { readFileSync } from "node:fs"
export * from "node:path"
`),
    ).toEqual(["1 vibest(node-import-style)", "2 vibest(node-import-style)"])
  })
})
