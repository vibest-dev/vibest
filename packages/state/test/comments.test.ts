import fs from "node:fs"

import { describe, expect, it } from "vitest"

import { hunkLines } from "../src/changes.ts"
import {
  cancelWriting,
  type Comment,
  commentCount,
  commentOn,
  commentPlace,
  commentsMessage,
  keepWriting,
  linesLabel,
  NO_REVIEW,
  startWriting,
  withoutSent,
  writeText,
} from "../src/comments.ts"

const PATCH = `diff --git a/a.rs b/a.rs
--- a/a.rs
+++ b/a.rs
@@ -1,4 +1,4 @@
 fn main() {
-    old();
+    new();
     last();
 }
`

const lines = hunkLines(PATCH, false)

const file = { group: "unstaged", path: "a.rs" } as const

const on = (from: number, to = from, text = "", diff: readonly string[] = lines): Comment => ({
  ...commentOn(file, diff, from, to)!,
  text,
})

const label = (comment: Comment, diff: readonly string[]): string =>
  linesLabel(commentPlace(comment, [{ group: "unstaged", lines: diff }]))

const added = (...blocks: string[]): string[] => {
  const all = blocks.join("").replace(/\n$/, "").split("\n")

  return [`@@ -0,0 +1,${all.length} @@`, ...all.map((line) => `+${line}`)]
}

describe("the message", () => {
  const expected = `Please go through these comments on the changes of feature in /srv/web.

a.rs, old line 2 to line 4:
\`\`\`diff
-    old();
+    new();
\`\`\`
Keep the old name.
`

  it("has the words of the desktop client, whose own test holds the same text", () => {
    const comment = on(2, 3, "Keep the old name.")
    const place = { start: { side: "old", number: 2 }, end: { side: "new", number: 4 } } as const

    expect(commentsMessage("feature", "/srv/web", [{ comment, place }])).toBe(expected)

    const desktop = new URL("../../desktop/crates/state/src/comments.rs", import.meta.url)

    expect(fs.readFileSync(desktop, "utf8")).toContain(expected)
  })

  it("says so when the lines are nowhere any more, and fences longer than the lines do", () => {
    const comment = on(1, 1, "Why?", added("```ts\n"))

    expect(commentsMessage("main", "/srv/web", [{ comment, place: null }])).toContain(
      "\na.rs, these lines have changed since:\n````diff\n+```ts\n````\nWhy?\n",
    )
  })
})

describe("the marked lines", () => {
  it("are those of one side, or all between two sides", () => {
    expect([linesLabel(on(2)), on(2).marked]).toEqual(["old line 2", ["-    old();"]])
    expect([linesLabel(on(3, 4)), on(3, 4).marked]).toEqual(["lines 2-3", ["+    new();", "     last();"]])
    expect([linesLabel(on(1, 3)), on(1, 3).marked]).toEqual(["lines 1-2", [" fn main() {", "+    new();"]])
    expect(on(3, 2)).toEqual(on(2, 3))
    expect(linesLabel(on(2, 3))).toBe("old line 2 to line 2")
  })

  it("are never the head of a hunk", () => {
    expect(commentOn(file, lines, 0, 0)).toBeNull()
  })
})

describe("the place of a comment", () => {
  const lower = ["@@ -1,4 +1,5 @@", "+// new", ...lines.slice(1)]

  it("follows its lines until they change", () => {
    const comment = on(3, 4)

    expect(label(comment, lines)).toBe("lines 2-3")
    expect(label(comment, lower)).toBe("lines 3-4")
    expect(commentPlace(comment, [{ group: "unstaged", lines: lower }])?.rows).toEqual([4, 5])
    expect(label(comment, hunkLines(PATCH.replace("new()", "newer()"), false))).toBe("these lines have changed since")
  })

  it("is in another group when the file is staged", () => {
    const diffs = [
      { group: "staged", lines: lower },
      { group: "unstaged", lines: ["@@ -9 +9 @@", "+more"] },
    ] as const

    expect(commentPlace(on(3, 4), diffs)?.group).toBe("staged")
  })

  it("is told from another one with the same text by the lines around", () => {
    const one = "fn one() {\n    go();\n}\n\n"
    const two = "fn two() {\n    go();\n}\n\n"
    const comment = on(6, 6, "", added(one, two))

    expect(label(comment, added(one, two))).toBe("line 6")
    expect(label(comment, added("// new\n", one, two))).toBe("line 7")
    expect(label(comment, added(two, one, one))).toBe("line 2")
    expect(label(comment, added(one))).toBe("these lines have changed since")
  })

  it("is known in a file of equal blocks", () => {
    const block = "{\n    go();\n}\n"

    expect(label(on(5, 5, "", added(block, block, block)), added(block, block, block))).toBe("line 5")
  })
})

describe("writing", () => {
  const texts = (comments: readonly Comment[]): string[] => comments.map(({ text }) => text)

  it("keeps the words of an open comment when another line is pressed", () => {
    const first = writeText(startWriting(NO_REVIEW, on(4)), " Second ")
    const next = startWriting(first, on(3))

    expect(texts(next.comments)).toEqual(["Second"])
    expect(next.writing?.comment.text).toBe("")
    expect(texts(keepWriting(writeText(next, "First")).comments)).toEqual(["First", "Second"])
  })

  it("changes a comment, drops it when it says nothing, and leaves it when cancelled", () => {
    const review = keepWriting(writeText(startWriting(NO_REVIEW, on(3)), "Why?"))
    const again = startWriting(review, review.comments[0]!)

    expect(texts(again.comments)).toEqual(["Why?"])
    expect(texts(keepWriting(writeText(again, "Why this?")).comments)).toEqual(["Why this?"])
    expect(texts(cancelWriting(writeText(again, "Why this?")).comments)).toEqual(["Why?"])
    expect(keepWriting(writeText(again, " ")).comments).toEqual([])
  })

  it("lets go only of what was sent", () => {
    const review = keepWriting(writeText(startWriting(NO_REVIEW, on(3)), "Why?"))
    const more = keepWriting(writeText(startWriting(review, on(4)), "And this?"))

    expect(texts(withoutSent(more, review.comments).comments)).toEqual(["And this?"])
  })
})

it("counts the comments", () => {
  expect([commentCount(1), commentCount(3)]).toEqual(["1 comment", "3 comments"])
})
