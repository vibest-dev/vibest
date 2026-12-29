import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

const source = `import { Context } from "effect"
import { LayerNode } from "@vibest/util/layer-node"
export class A extends Context.Service<A, {}>()("vibest/A") {}
export class B extends Context.Service<B, {}>()("@vibest/B") {}
export class C extends HttpApiMiddleware.Service<C>()("@vibest/server/C") {}
export const D = Context.Reference<string>("@vibest/D/Item", { defaultValue: () => "" })
export const E = Context.Reference<string>("@vibest/D/item", { defaultValue: () => "" })
export const node = LayerNode.make({ name: "test/F", layer, deps: [] })
export const other = LayerNode.make({ name: "@vibest/F", layer, deps: [] })
export const G = Context.Service<string>("vibest/G")
export const H = Context.Service<string>("@vibest/H")
export const I = Context.Reference<string>("@vibest/I/Item/More", { defaultValue: () => "" })
`

describe("service-key", () => {
  const batch = oxlintBatch()

  const packageFindings = (dir, name) => {
    const read = batch.files({ [`${dir}/package.json`]: JSON.stringify({ name }), [`${dir}/src/a.ts`]: source })

    return () => read()[`${dir}/src/a.ts`]
  }

  const core = packageFindings("packages/core", "@vibest/core")
  const server = packageFindings("packages/server", "@vibest/server")

  it("takes the short @vibest/<Name> form in core", () => {
    expect(core()).toEqual([
      "10 vibest(service-key)",
      "12 vibest(service-key)",
      "3 vibest(service-key)",
      "5 vibest(service-key)",
      "7 vibest(service-key)",
      "8 vibest(service-key)",
    ])
  })

  it("takes @vibest/<package>/<Name> in every other package", () => {
    expect(server()).toEqual([
      "10 vibest(service-key)",
      "11 vibest(service-key)",
      "12 vibest(service-key)",
      "3 vibest(service-key)",
      "4 vibest(service-key)",
      "6 vibest(service-key)",
      "7 vibest(service-key)",
      "8 vibest(service-key)",
      "9 vibest(service-key)",
    ])
  })
})
