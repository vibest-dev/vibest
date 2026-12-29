import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("no-comments", () => {
  const batch = oxlintBatch()

  const ordinaryComments = batch.file(`// a line comment
/* a block comment */
/** a JSDoc comment */
export const one = 1 // a trailing comment
`)

  it("reports line, block and JSDoc comments", () => {
    expect(ordinaryComments()).toEqual([
      "1 vibest(no-comments)",
      "2 vibest(no-comments)",
      "3 vibest(no-comments)",
      "4 vibest(no-comments)",
    ])
  })

  const directives = batch.file(`#!/usr/bin/env bun
/// <reference types="node" />
// @ts-expect-error the fixture assigns a number to a string
export const name: string = 1
// @ts-ignore
export const other: string = 2
// oxlint-disable-next-line eslint/no-unused-vars -- fixture
const unused = 1
/* oxlint-disable-next-line eslint/no-unused-vars -- fixture */
const unusedToo = 1
/** @ts-expect-error the fixture assigns a number to a string */
export const third: string = 3
`)

  it("allows a shebang, TypeScript directives, triple-slash references and lint directives", () => {
    expect(directives()).toEqual([])
  })

  const enableDirectives = batch.file(`/* oxlint-disable eslint/no-unused-vars */
const unused = 1
/* oxlint-enable eslint/no-unused-vars */
// eslint-disable-next-line eslint/no-unused-vars -- fixture
const unusedToo = 1
// eslint-enable
// oxlint-enable
export const one = 1
`)

  it("allows oxlint-enable and eslint-enable directives, with or without rules", () => {
    expect(enableDirectives()).toEqual([])
  })

  const mentionsDirective = batch.file(`// remember to oxlint-enable later\nexport const one = 1\n`)

  it("still reports a comment that only mentions a directive", () => {
    expect(mentionsDirective()).toEqual(["1 vibest(no-comments)"])
  })
})
