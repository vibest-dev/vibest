import { describe, expect, it } from "vitest"

import { listWidthIn } from "../src/layout.ts"

describe("the width of the list", () => {
  it.each([
    ["a phone", 390, 844, null],
    ["a phone held sideways", 932, 430, null],
    ["a small tablet upright", 600, 960, null],
    ["a small tablet sideways", 960, 600, 307],
    ["a low window", 960, 599, null],
    ["an iPad mini upright", 744, 1133, null],
    ["an iPad mini sideways", 1133, 744, 363],
    ["an Android tablet upright", 800, 1280, null],
    ["an Android tablet sideways", 1280, 800, 380],
    ["an iPad upright", 834, 1210, null],
    ["an iPad sideways", 1210, 834, 380],
    ["a large iPad upright", 1024, 1366, 328],
    ["half of a large iPad", 678, 1024, null],
    ["a page of 639", 940, 800, null],
    ["a page of 640", 941, 800, 301],
  ])("%s", (_, width, height, list) => {
    expect(listWidthIn({ width, height })).toBe(list)
  })
})
