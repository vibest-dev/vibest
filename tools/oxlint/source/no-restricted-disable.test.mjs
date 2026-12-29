import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"
import { parseDisableDirective } from "./shared.mjs"

describe("parseDisableDirective", () => {
  it("ignores ordinary comments", () => {
    expect(parseDisableDirective("not a disable directive")).toBeNull()
  })

  it("treats a missing rule list as a blanket disable", () => {
    expect(parseDisableDirective("eslint-disable")).toEqual({ rules: null })
    expect(parseDisableDirective("oxlint-disable")).toEqual({ rules: null })
  })

  it("keeps only the rule name when a disable lists several", () => {
    expect(parseDisableDirective("eslint-disable-next-line unicorn/prefer-node-protocol, no-console")).toEqual({
      rules: ["unicorn/prefer-node-protocol", "no-console"],
    })
  })
})

describe("no-restricted-disable", () => {
  const batch = oxlintBatch()

  const nodeProtocol = [
    "unicorn/prefer-node-protocol",
    "prefer-node-protocol",
    "node/prefer-node-protocol",
    "eslint-plugin-unicorn/prefer-node-protocol",
  ].map((rule) => ({
    rule,
    findings: batch.file(`// oxlint-disable-next-line ${rule}
import os from "os"
export const cpus = os.cpus()
`),
  }))

  it.each(nodeProtocol)("refuses disabling $rule", ({ findings }) => {
    expect(findings()).toContain("1 vibest(no-restricted-disable)")
  })

  const maxLinesBody = Array.from({ length: 1001 }, (_, i) => `export const line${i} = ${i}`).join("\n")

  const maxLines = ["eslint/max-lines", "max-lines", "oxc/max-lines"].map((rule) => ({
    rule,
    findings: batch.file(`/* oxlint-disable ${rule} */\n${maxLinesBody}\n`),
  }))

  it.each(maxLines)("refuses disabling $rule on a file over the limit", ({ findings }) => {
    expect(findings()).toContain("1 vibest(no-restricted-disable)")
  })

  const vibestRules = [
    "event-reads",
    "no-payload-sql",
    "projector-writes",
    "no-background-loop",
    "sql-boundary",
    "core-no-node",
    "no-comments",
    "no-module-let",
    "no-src-tests",
  ].map((rule) => ({
    rule,
    findings: batch.file(`// oxlint-disable-next-line vibest/${rule}\nexport const one = 1\n`),
  }))

  it.each(vibestRules)("refuses disabling vibest/$rule", ({ findings }) => {
    expect(findings()).toContain("1 vibest(no-restricted-disable)")
  })

  const blanket = batch.file(`// eslint-disable\nexport const one = 1\n`)

  it("refuses a blanket disable", () => {
    expect(blanket()).toEqual(["1 vibest(no-restricted-disable)"])
  })

  const allowed = batch.file(`// oxlint-disable-next-line eslint/no-unused-vars -- fixture\nconst unused = 1\n`)

  it("allows disabling other rules", () => {
    expect(allowed()).toEqual([])
  })
})
