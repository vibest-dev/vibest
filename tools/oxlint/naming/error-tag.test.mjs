import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("error-tag", () => {
  it("reports a tagged or guided error of the contract whose tag ends in Error", () => {
    const source = `import { Schema } from "effect"
export class A extends Schema.TaggedError<A>()("McpAuthError", {}) {}
export class B extends Schema.TaggedErrorClass<B>()("IssueStoreError", {}) {}
export class C extends GuidedError<C>()("ProviderRequestError", {}, 502, () => ({ action: "" })) {}
export class D extends Schema.TaggedError<D>()("McpAuthRequired", {}) {}
export class E extends GuidedError<E>()("InvalidRequestError", {}, 400, () => ({ action: "" })) {}
`

    expect(oxlintFindings(source, "packages/schema/src/a.ts")).toEqual([
      "2 vibest(error-tag)",
      "3 vibest(error-tag)",
      "4 vibest(error-tag)",
    ])
    expect(oxlintFindings(source, "packages/core/src/a.ts")).toEqual([])
  })
})
