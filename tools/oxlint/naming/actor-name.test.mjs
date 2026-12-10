import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("actor-name", () => {
  it("reports a type, interface, class or constant named *Sender or *From in source, and nothing else", () => {
    const source = `export const AgentFrom = 1
export type Sender = string
export interface PluginSender { readonly plugin: string }
export class UserSender {}
export const SessionActor = 2
export const queuedFrom = 3
export type Actor = string
`

    expect(oxlintFindings(source, "packages/schema/src/a.ts")).toEqual([
      "1 vibest(actor-name)",
      "2 vibest(actor-name)",
      "3 vibest(actor-name)",
      "4 vibest(actor-name)",
    ])
    expect(oxlintFindings(source, "packages/core/test/a.test.ts")).toEqual([])
  })
})
