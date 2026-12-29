import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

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

    expect(
      oxlintFindingsOf({
        "packages/schema/src/a.ts": source,
        "packages/core/test/a.test.ts": source,
      }),
    ).toEqual({
      "packages/schema/src/a.ts": [
        "1 vibest(actor-name)",
        "2 vibest(actor-name)",
        "3 vibest(actor-name)",
        "4 vibest(actor-name)",
      ],
      "packages/core/test/a.test.ts": [],
    })
  })
})
