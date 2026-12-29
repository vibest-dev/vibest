import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { isAntiSlop, oxlintBatch, root } from "./findings.mjs"

const antiSlopCases = [
  {
    rule: "anti-slop/no-array-filter-map",
    reported: `export const f = (xs: number[]) => xs.filter((x) => x > 1).map((x) => x * 2)
export const g = (xs: number[]) => xs.map((x) => x * 2).filter((x) => x > 1)
`,
    findings: ["1 anti-slop(no-array-filter-map)", "2 anti-slop(no-array-filter-map)"],
    accepted: `export const f = (xs: number[]) => xs.flatMap((x) => (x > 1 ? [x * 2] : []))
`,
  },
  {
    rule: "anti-slop/no-chained-type-assertions",
    reported: `export const f = (x: string) => x as unknown as number
`,
    findings: ["1 anti-slop(no-chained-type-assertions)"],
    accepted: `export const f = (x: string) => x as string
`,
  },
  {
    rule: "anti-slop/no-conditional-empty-object-spread",
    reported: `export const f = (a: boolean) => ({ ...(a ? { b: 1 } : {}) })
`,
    findings: ["1 anti-slop(no-conditional-empty-object-spread)"],
    accepted: `export const f = (a: boolean) => ({ b: a ? 1 : undefined })
`,
  },
  {
    rule: "anti-slop/no-known-value-widening",
    reported: `export const f = () => {
  const value: unknown = 1

  return value
}
`,
    findings: ["2 anti-slop(no-known-value-widening)"],
    accepted: `export const f = () => {
  const value: number = 1

  return value
}
`,
  },
  {
    rule: "anti-slop/no-module-mocking",
    reported: `import { vi } from "vitest"

vi.mock("./a.ts")
`,
    findings: ["3 anti-slop(no-module-mocking)"],
    accepted: `import { vi } from "vitest"

export const spy = vi.fn()
`,
  },
  {
    rule: "anti-slop/no-object-parameters",
    reported: `export const f = (input: object) => input
`,
    findings: ["1 anti-slop(no-object-parameters)"],
    accepted: `type Input = { readonly a: number }

export const f = (input: Input) => input.a
`,
  },
  {
    rule: "anti-slop/no-reduce-accumulator-copy",
    reported: `export const f = (xs: number[]) => xs.reduce((acc: number[], x) => acc.concat(x), [])
`,
    findings: ["1 anti-slop(no-reduce-accumulator-copy)"],
    accepted: `export const f = (xs: number[]) => xs.reduce((acc, x) => acc + x, 0)
`,
  },
  {
    rule: "anti-slop/no-reflect-apply",
    reported: `export const f = (g: () => number) => Reflect.apply(g, undefined, [])
`,
    findings: ["1 anti-slop(no-reflect-apply)"],
    accepted: `export const f = (g: () => number) => g()
`,
  },
  {
    rule: "anti-slop/no-reflect-get",
    reported: `export const f = (o: { a: number }) => Reflect.get(o, "a")
`,
    findings: ["1 anti-slop(no-reflect-get)"],
    accepted: `export const f = (o: { a: number }) => o.a
`,
  },
  {
    rule: "anti-slop/no-runtime-typeof",
    reported: `export const f = (x: string | number) => typeof x === "string"
`,
    findings: ["1 anti-slop(no-runtime-typeof)"],
    accepted: `export const f = (x: string) => x.length
`,
  },
  {
    rule: "anti-slop/no-shape-in-symbol-names",
    reported: `export const rowShape = 1
`,
    findings: ["1 anti-slop(no-shape-in-symbol-names)"],
    accepted: `export const rowLayout = 1
`,
  },
  {
    rule: "anti-slop/no-unknown-parameters",
    reported: `export const f = (x: unknown) => String(x)
`,
    findings: ["1 anti-slop(no-unknown-parameters)"],
    accepted: `export const f = (cause: unknown) => String(cause)
`,
  },
  {
    rule: "anti-slop/no-unknown-returns",
    reported: `export function f(): unknown {
  return 1
}
`,
    findings: ["1 anti-slop(no-unknown-returns)", "2 anti-slop(no-known-value-widening)"],
    accepted: `export function f(): number {
  return 1
}
`,
  },
  {
    rule: "anti-slop/no-unknown-type-aliases",
    reported: `export type Value = unknown
`,
    findings: ["1 anti-slop(no-unknown-type-aliases)"],
    accepted: `export type Value = number
`,
  },
  {
    rule: "anti-slop/no-unsafe-dictionary-type",
    reported: `export type Bag = Record<string, unknown>
`,
    findings: ["1 anti-slop(no-unsafe-dictionary-type)"],
    accepted: `export type Bag = Record<string, number>
`,
  },
  {
    rule: "anti-slop/no-widen-then-assert",
    reported: `export const f = () => {
  const value: unknown = "a"

  return value as string
}
`,
    findings: ["2 anti-slop(no-known-value-widening)", "4 anti-slop(no-widen-then-assert)"],
    accepted: `export const f = () => {
  const value = "a"

  return value
}
`,
  },
  {
    rule: "anti-slop/require-readable-spacing",
    reported: `export const f = (a: number) => {
  const b = a + 1
  return b
}
`,
    findings: ["3 anti-slop(require-readable-spacing)"],
    accepted: `export const f = (a: number) => {
  const b = a + 1

  return b
}
`,
  },
  {
    rule: "anti-slop-effect/no-manual-effect-error-tag",
    reported: `import { Effect } from "effect"

export const f = (e: Effect.Effect<number, { readonly _tag: "A" }>) =>
  Effect.catch(e, (error) => (error._tag === "A" ? Effect.succeed(1) : Effect.fail(error)))
`,
    findings: ["4 anti-slop-effect(no-manual-effect-error-tag)"],
    accepted: `import { Effect } from "effect"

export const f = (e: Effect.Effect<number, { readonly _tag: "A" }>) => Effect.catchTag(e, "A", () => Effect.succeed(1))
`,
  },
  {
    rule: "anti-slop-effect/no-manual-tag-comparison",
    reported: `type T = { readonly _tag: "A" } | { readonly _tag: "B" }

export const f = (t: T) => t._tag === "A"
`,
    findings: ["3 anti-slop-effect(no-manual-tag-comparison)"],
    accepted: `type T = { readonly kind: "A" } | { readonly kind: "B" }

export const f = (t: T) => t.kind === "A"
`,
  },
  {
    rule: "anti-slop-effect/no-manual-tagged-construction",
    reported: `export const a = { _tag: "A", value: 1 }
`,
    findings: ["1 anti-slop-effect(no-manual-tagged-construction)"],
    accepted: `export const a = { kind: "A", value: 1 }
`,
  },
  {
    rule: "anti-slop-effect/no-service-constructor-imports",
    reported: `import { makeStore } from "./store.ts"

export const s = makeStore
`,
    findings: ["1 anti-slop-effect(no-service-constructor-imports)"],
    accepted: `import { Store } from "./store.ts"

export const s = Store
`,
  },
  {
    rule: "anti-slop-effect/prefer-effect-match",
    reported: `export const f = (x: "a" | "b" | "c") => (x === "a" ? 1 : x === "b" ? 2 : 3)
`,
    findings: ["1 anti-slop-effect(prefer-effect-match)"],
    accepted: `export const f = (x: "a" | "b") => (x === "a" ? 1 : 2)
`,
  },
]

describe("anti-slop", () => {
  const batch = oxlintBatch({ keep: isAntiSlop })

  const checked = antiSlopCases.map((entry) => ({
    ...entry,
    reportedFindings: batch.file(entry.reported),
    acceptedFindings: batch.file(entry.accepted),
  }))

  it.each(checked)("$rule reports its pattern", ({ reportedFindings, findings }) => {
    expect(reportedFindings()).toEqual(findings)
  })

  it.each(checked)("$rule accepts the same intent written plainly", ({ acceptedFindings }) => {
    expect(acceptedFindings()).toEqual([])
  })

  it("every enabled anti-slop rule has a case", () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, ".oxlintrc.json"), "utf8"))

    const enabled = Object.entries(config.rules).flatMap(([rule, level]) =>
      isAntiSlop(rule) && level !== "off" ? [rule] : [],
    )

    expect(antiSlopCases.map(({ rule }) => rule).toSorted()).toEqual(enabled.toSorted())
  })

  it("require-safety-comment-for-type-assertion, off in the config, reports an assertion without a SAFETY note when enabled", () => {
    const safety = oxlintBatch({
      rules: { "anti-slop/require-safety-comment-for-type-assertion": "error" },
      keep: isAntiSlop,
    })

    const bare = safety.file(`export const f = (x: string | number) => x as string\n`)

    const commented = safety.file(
      `export const f = (x: string | number) =>\n  // SAFETY: callers pass a string\n  x as string\n`,
    )

    const asConst = safety.file(`export const f = () => ["a"] as const\n`)

    expect(bare()).toEqual(["1 anti-slop(require-safety-comment-for-type-assertion)"])
    expect(commented()).toEqual([])
    expect(asConst()).toEqual([])
  })
})
