import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("node-import-style", () => {
  const batch = oxlintBatch()

  const canonical = batch.file(`import childProcess from "node:child_process"
import fs from "node:fs"
import fsPromises from "node:fs/promises"
import type { Stats } from "node:fs"
import { type Dirent } from "node:fs"
export type { Stats } from "node:fs"
export { type Stats as FsStats } from "node:fs"
export const all = [childProcess, fs, fsPromises]
export type Used = [Stats, Dirent]
`)

  it("accepts default imports under their canonical names, and type-only imports", () => {
    expect(canonical()).toEqual([])
  })

  const namedAndNamespace = batch.file(`import { readFileSync } from "node:fs"
import * as path from "node:path"
export const all = [readFileSync, path]
`)

  it("rejects named and namespace imports", () => {
    expect(namedAndNamespace()).toEqual(["1 vibest(node-import-style)", "2 vibest(node-import-style)"])
  })

  const adHocAndSubpath = batch.file(`import nodePath from "node:path"
import fs from "node:fs"
import fsp from "node:fs/promises"
export const all = [nodePath, fs, fsp]
`)

  it("rejects ad-hoc names, and the short name for a subpath when its parent is imported too", () => {
    expect(adHocAndSubpath()).toEqual(["1 vibest(node-import-style)", "3 vibest(node-import-style)"])
  })

  const reexports = batch.file(`export { readFileSync } from "node:fs"
export * from "node:path"
`)

  it("rejects re-exports from builtins", () => {
    expect(reexports()).toEqual(["1 vibest(node-import-style)", "2 vibest(node-import-style)"])
  })
})
