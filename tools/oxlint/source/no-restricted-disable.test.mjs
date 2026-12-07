import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"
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
  it.each([
    "unicorn/prefer-node-protocol",
    "prefer-node-protocol",
    "node/prefer-node-protocol",
    "eslint-plugin-unicorn/prefer-node-protocol",
  ])("refuses disabling %s", (rule) => {
    expect(
      oxlintFindings(`// oxlint-disable-next-line ${rule}
import os from "os"
export const cpus = os.cpus()
`),
    ).toContain("1 vibest(no-restricted-disable)")
  })

  it.each(["eslint/max-lines", "max-lines", "oxc/max-lines"])(
    "refuses disabling %s on a file over the limit",
    (rule) => {
      const body = Array.from({ length: 1001 }, (_, i) => `export const line${i} = ${i}`).join("\n")
      expect(oxlintFindings(`/* oxlint-disable ${rule} */\n${body}\n`)).toContain("1 vibest(no-restricted-disable)")
    },
  )

  it.each([
    "event-reads",
    "no-payload-sql",
    "projector-writes",
    "no-background-loop",
    "sql-boundary",
    "core-no-node",
    "no-comments",
    "no-module-let",
    "no-src-tests",
  ])("refuses disabling vibest/%s", (rule) => {
    expect(oxlintFindings(`// oxlint-disable-next-line vibest/${rule}\nexport const one = 1\n`)).toContain(
      "1 vibest(no-restricted-disable)",
    )
  })

  it("refuses a blanket disable", () => {
    expect(oxlintFindings(`// eslint-disable\nexport const one = 1\n`)).toEqual(["1 vibest(no-restricted-disable)"])
  })

  it("allows disabling other rules", () => {
    expect(oxlintFindings(`// oxlint-disable-next-line eslint/no-unused-vars -- fixture\nconst unused = 1\n`)).toEqual(
      [],
    )
  })
})
