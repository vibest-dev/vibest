import type { VibestHarness } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { chosenHarness, firstPrompt, shortPath } from "./composer.ts"

const harnesses: VibestHarness[] = [
  { id: "codex", availability: "setup" },
  { id: "claude", availability: "available" },
  { id: "pi", availability: "available" },
]

describe("chosenHarness", () => {
  it("keeps the picked harness while it can start", () => {
    expect(chosenHarness(harnesses, "pi")?.id).toBe("pi")
  })

  it("falls back to the first harness that can start when the pick can't or there is none", () => {
    expect(chosenHarness(harnesses, "codex")?.id).toBe("claude")
    expect(chosenHarness(harnesses, null)?.id).toBe("claude")
    expect(chosenHarness([{ id: "codex", availability: "missing" }], null)).toBeNull()
  })
})

it("writes a folder under home the way a shell prompt does", () => {
  expect(shortPath("/Users/me/code/demo", "/Users/me")).toBe("~/code/demo")
  expect(shortPath("/Users/meet/demo", "/Users/me")).toBe("/Users/meet/demo")
})

it("sends the typed text without surrounding blank lines", () => {
  expect(firstPrompt("\n  fix the tests \n")).toBe("fix the tests")
})
