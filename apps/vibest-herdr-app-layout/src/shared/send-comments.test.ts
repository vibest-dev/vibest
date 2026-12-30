import { commentOnDiff, commentOnPassage, commentOnTextLines, pullDiffLayout } from "@vibest/state/comments"
import { describe, expect, it } from "vitest"

import { sendDocumentComments, sendPullComments } from "./send-comments.ts"

describe("sendDocumentComments", () => {
  it("re-reads the file at Send, strips frontmatter, and marks rewritten passages as changed", async () => {
    const before = "# Plan\n\nKeep the cart total accurate.\n"
    const needle = "Keep the cart total accurate."
    const start = before.indexOf(needle)

    const comment = {
      ...commentOnPassage("plan.md", needle, { start, end: start + needle.length }, before)!,
      text: "Add tax too.",
    }

    let sent = ""

    const relocated = await sendDocumentComments(
      "/work/plan.md",
      [comment],
      async () => "---\ntitle: Plan\n---\nIntro.\n\n# Plan\n\nKeep the cart total accurate.\n",
      async (message) => {
        sent = message
      },
    )

    expect(relocated).toBeNull()
    expect(sent).toContain("\nplan.md:\n> Keep the cart total accurate.\nAdd tax too.\n")

    const changed = await sendDocumentComments(
      "/work/plan.md",
      [comment],
      async () => "# Plan\n\nDrop discounts completely.\n",
      async (message) => {
        sent = message
      },
    )

    expect(changed).toBeNull()
    expect(sent).toContain(
      "\nplan.md, this passage has changed since:\n> Keep the cart total accurate.\nAdd tax too.\n",
    )
  })

  it("refuses without sending when the file can no longer be read", async () => {
    const before = "Keep the cart total accurate.\n"
    const comment = { ...commentOnPassage("plan.md", "cart total", { start: 9, end: 19 }, before)!, text: "Check." }
    let called = false

    const refused = await sendDocumentComments(
      "/work/plan.md",
      [comment],
      async () => null,
      async () => {
        called = true
      },
    )

    expect(refused).toBe("Couldn't read the file, so nothing was sent")
    expect(called).toBe(false)
  })

  it("re-reads a plain text file at Send, tracks shifted lines, and marks edited lines as changed", async () => {
    const before = [
      "09:41:10  info   starting build",
      "09:41:10  info   reading pricing.json",
      "09:41:11  info   rendering /",
      "09:41:11  info   rendering /docs",
      "09:41:12  error  /pricing: Team price missing",
      "09:41:12  error  1 page was left out",
      "09:41:12  info   done",
    ].join("\n")

    const comment = {
      ...commentOnTextLines("build.log", { start: 5, end: 6 }, before)!,
      text: "Why did this not stop the build?",
    }

    let sent = ""

    const shifted = await sendDocumentComments(
      "/work/build.log",
      [comment],
      async () => `09:41:09  info   cache warm\n${before}`,
      async (message) => {
        sent = message
      },
    )

    expect(shifted).toBeNull()
    expect(sent).toBe(
      [
        "Please go through these comments on /work/build.log.",
        "",
        "build.log, lines 6-7:",
        "> 09:41:12  error  /pricing: Team price missing",
        "> 09:41:12  error  1 page was left out",
        "Why did this not stop the build?",
        "",
      ].join("\n"),
    )

    const changed = await sendDocumentComments(
      "/work/build.log",
      [comment],
      async () => before.replace("1 page was left out", "0 pages left out"),
      async (message) => {
        sent = message
      },
    )

    expect(changed).toBeNull()
    expect(sent).toContain("\nbuild.log, this passage has changed since:\n")
  })
})

describe("sendPullComments", () => {
  const initialDiff = [
    "diff --git a/app/cart.go b/app/cart.go",
    "--- a/app/cart.go",
    "+++ b/app/cart.go",
    "@@ -1,2 +1,3 @@",
    " package app",
    "-var total = 1",
    "+var total = 2",
    "+var free = total >= 25",
    "",
  ].join("\n")

  const shiftedDiff = [
    "diff --git a/app/cart.go b/app/cart.go",
    "--- a/app/cart.go",
    "+++ b/app/cart.go",
    "@@ -1,2 +1,4 @@",
    " package app",
    '+var currency = "USD"',
    "-var total = 1",
    "+var total = 2",
    "+var free = total >= 25",
    "",
  ].join("\n")

  const rewrittenDiff = [
    "diff --git a/app/cart.go b/app/cart.go",
    "--- a/app/cart.go",
    "+++ b/app/cart.go",
    "@@ -1,2 +1,2 @@",
    " package app",
    "-var total = 1",
    "+var total = 99",
    "",
  ].join("\n")

  const loaded = pullDiffLayout(initialDiff)
  const file = loaded.files[0]!
  const comment = { ...commentOnDiff(file.path, file.lines, 3)!, text: "Clamp negative totals." }
  const subject = { number: 31, title: "Include discounts", head: "fix/cart" }

  it("re-reads the pull diff at Send for updated line numbers and changed lines, falling back when fetch fails", async () => {
    let sent = ""
    let refreshedFiles = 0

    const moved = await sendPullComments(
      subject,
      [comment],
      async () => shiftedDiff,
      loaded.files,
      async (message, fresh) => {
        sent = message
        refreshedFiles = fresh?.files.length ?? 0
      },
    )

    expect(moved).toBeNull()
    expect(refreshedFiles).toBe(1)
    expect(sent).toContain("\napp/cart.go, line 3:\n")

    const stale = await sendPullComments(
      subject,
      [comment],
      async () => rewrittenDiff,
      loaded.files,
      async (message) => {
        sent = message
      },
    )

    expect(stale).toBeNull()
    expect(sent).toContain("\napp/cart.go, these lines have changed since:\n")

    const fallback = await sendPullComments(
      subject,
      [comment],
      async () => {
        throw new Error("offline")
      },
      loaded.files,
      async (message, fresh) => {
        sent = message
        refreshedFiles = fresh === null ? -1 : fresh.files.length
      },
    )

    expect(fallback).toBeNull()
    expect(refreshedFiles).toBe(-1)
    expect(sent).toContain("\napp/cart.go, line 2:\n")
  })
})
