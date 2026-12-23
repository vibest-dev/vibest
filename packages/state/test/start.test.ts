import { describe, expect, it } from "vitest"

import { chosenHarness, firstPrompt, nextMenuHover, shortPath, switchDraft } from "../src/start.ts"
import type { VibestHarness } from "../src/vibest-model.ts"

const harnesses: VibestHarness[] = [
  { id: "codex", availability: "setup" },
  { id: "claude", availability: "available" },
  { id: "pi", availability: "available" },
]

describe("switchDraft", () => {
  it("keeps each project's draft apart when switching between start pages", () => {
    const drafts = new Map<string, string>()

    expect(switchDraft(drafts, null, "", "a")).toBe("")
    expect(switchDraft(drafts, "a", "fix the login", "b")).toBe("")
    expect(switchDraft(drafts, "b", "write docs", "a")).toBe("fix the login")
    expect(switchDraft(drafts, "a", "fix the login page", "b")).toBe("write docs")
  })
})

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
  expect(shortPath("/Users/me", "/Users/me")).toBe("~")
  expect(shortPath("/Users/me/code/demo", "/Users/me")).toBe("~/code/demo")
  expect(shortPath("/Users/meet/demo", "/Users/me")).toBe("/Users/meet/demo")
})

it("launches with the typed text without surrounding blank lines", () => {
  expect(firstPrompt("\n  fix the tests \n")).toBe("fix the tests")
})

it("cycles keyboard menu hover from null or an active item", () => {
  const ids = ["a", "b", "c"]

  expect(nextMenuHover(ids, null, "down")).toBe("a")
  expect(nextMenuHover(ids, null, "up")).toBe("c")
  expect(nextMenuHover(ids, "a", "down")).toBe("b")
  expect(nextMenuHover(ids, "a", "up")).toBe("c")
  expect(nextMenuHover([], null, "down")).toBeNull()
})
