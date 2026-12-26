import { describe, expect, it } from "vitest"

import { listWidthIn } from "../src/layout.ts"

describe("the width of the list", () => {
  it.each([
    ["a phone", 390, 844, null],
    ["a phone held sideways", 932, 430, null],
    ["a small tablet upright", 600, 960, null],
    ["a small tablet sideways", 960, 600, 307],
    ["an iPad upright", 744, 1133, 280],
    ["a large tablet sideways", 1366, 1024, 380],
    ["half of a large tablet", 683, 1024, null],
  ])("%s", (_, width, height, list) => {
    expect(listWidthIn({ width, height })).toBe(list)
  })
})
