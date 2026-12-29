import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("not-found-tag", () => {
  it("reports NoSuch, Unknown<Entity> and NotFoundError tags of tagged errors in the contract, but not the frozen NoSuchSession of server.stop", () => {
    const source = `import { Schema } from "effect"
export class A extends Schema.TaggedError<A>()("NoSuchMachine", {}) {}
export class B extends Schema.TaggedError<B>()("UnknownMachine", {}) {}
export class C extends Schema.TaggedErrorClass<C>()("McpNotFoundError", {}) {}
export class D extends Schema.TaggedError<D>()("SessionNotFound", {}) {}
export class E extends Schema.TaggedError<E>()("Unknown", {}) {}
export class F extends Schema.TaggedError<F>()("NoSuchSession", {}) {}
`

    expect(
      oxlintFindingsOf({
        "packages/schema/src/a.ts": source,
        "packages/core/src/a.ts": source,
      }),
    ).toEqual({
      "packages/schema/src/a.ts": [
        "2 vibest(not-found-tag)",
        "3 vibest(not-found-tag)",
        "4 vibest(error-tag)",
        "4 vibest(not-found-tag)",
      ],
      "packages/core/src/a.ts": [],
    })
  })
})
