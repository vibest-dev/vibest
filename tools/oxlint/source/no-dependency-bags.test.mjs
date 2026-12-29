import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("no-dependency-bags", () => {
  it("package source refuses a parameter whose record holds a service", () => {
    const source = `import type { Bus } from "./bus.ts"
import type { Effect, Scope } from "effect"
interface Deps {
  readonly bus: Bus.Interface
}
type Scoped = { readonly scope: Scope.Scope }
declare const fallback: Deps
export const a = (deps: { readonly bus: Bus.Interface }) => deps
export const b = ({ bus }: Deps) => bus
export function c(deps: Scoped) {
  return deps
}
export const d = function (deps: { readonly pool: Pool["Service"] }) {
  return deps
}
export const e = (n: number, deps: Deps = fallback) => [n, deps]
export const f = (options: { readonly socket: string; readonly run: () => Effect.Effect<void> }) => options
export const g = (bus: Bus.Interface) => bus
`

    const findings = oxlintFindingsOf({
      "packages/server/src/a.ts": source,
      "packages/server/test/a.test.ts": source,
      "packages/cli/fakes/a.ts": source,
    })

    expect(findings["packages/server/src/a.ts"]).toEqual([
      "10 vibest(no-dependency-bags)",
      "13 vibest(no-dependency-bags)",
      "16 vibest(no-dependency-bags)",
      "8 vibest(no-dependency-bags)",
      "9 vibest(no-dependency-bags)",
    ])
    expect(findings["packages/server/test/a.test.ts"]).not.toContain("8 vibest(no-dependency-bags)")
    expect(findings["packages/cli/fakes/a.ts"]).not.toContain("8 vibest(no-dependency-bags)")
  })
})
