import fs from "node:fs"

import { describe, expect, it } from "vitest"

import { hunkLines, repositoryOptions } from "../src/changes.ts"
import {
  cancelWriting,
  type Comment,
  commentCount,
  commentOn,
  commentPlace,
  commentsMessage,
  diffVersion,
  diffVersions,
  followSeen,
  isSeen,
  keepWriting,
  lineLabel,
  newFileVersion,
  NO_REVIEW,
  reviewed,
  reviewKey,
  startWriting,
  toggleSeen,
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

const on = (index: number, text = "", diff: readonly string[] = lines): Comment => ({
  ...commentOn(file, diff, index)!,
  text,
})

const label = (comment: Comment, diff: readonly string[]): string =>
  lineLabel(commentPlace(comment, [{ group: "unstaged", lines: diff }])?.line ?? null)

const added = (...blocks: string[]): string[] => {
  const all = blocks.join("").replace(/\n$/, "").split("\n")

  return [`@@ -0,0 +1,${all.length} @@`, ...all.map((line) => `+${line}`)]
}

describe("the message", () => {
  it("has the words of the desktop client", () => {
    const desktop = fs.readFileSync(new URL("../../desktop/crates/state/src/comments.rs", import.meta.url), "utf8")

    const [head, each] = ["Please go through", "\\n{}, {lines}"].map((start) => {
      const at = desktop.indexOf(`"${start}`)

      return desktop.slice(at + 1, desktop.indexOf('"', at + 1)).replaceAll("\\n", "\n")
    })

    const expected = [
      head!.replace("{branch}", "feature").replace("{folder}", "/srv/web"),
      each!
        .replace("{}", "a.rs")
        .replace("{lines}", "old line 4")
        .replaceAll("{fence}", "```")
        .replace("{marked}", "-    old();")
        .replace("{said}", "Keep the old name."),
    ].join("")

    const comment = on(2, "Keep the old name.")

    expect(commentsMessage("feature", "/srv/web", [{ comment, line: { side: "old", number: 4 } }])).toBe(expected)
    expect(expected).toBe(
      "Please go through these comments on the changes of feature in /srv/web.\n\na.rs, old line 4:\n```diff\n-    old();\n```\nKeep the old name.\n",
    )
    expect(desktop).toContain(`"${lineLabel(null)}"`)
  })

  it("says so when the line is nowhere any more, and its fence is longer than one in the line", () => {
    const comment = on(1, "Why?", added("```ts\n"))

    expect(commentsMessage("main", "/srv/web", [{ comment, line: null }])).toContain(
      "\na.rs, these lines have changed since:\n````diff\n+```ts\n````\nWhy?\n",
    )
  })
})

it("names a line by its number after the change, a removed one by its old number", () => {
  expect([2, 3, 4].map((index) => lineLabel(on(index).line))).toEqual(["old line 2", "line 2", "line 3"])
  expect(commentOn(file, lines, 0)).toBeNull()
})

describe("the place of a comment", () => {
  const lower = ["@@ -1,4 +1,5 @@", "+// new", ...lines.slice(1)]

  it("follows its line until it changes", () => {
    const comment = on(3)

    expect(label(comment, lines)).toBe("line 2")
    expect(commentPlace(comment, [{ group: "unstaged", lines: lower }])).toEqual({
      line: { side: "new", number: 3 },
      row: 4,
    })
    expect(label(comment, hunkLines(PATCH.replace("new()", "newer()"), false))).toBe("these lines have changed since")
  })

  it("is in another group when the file is staged", () => {
    const diffs = [
      { group: "staged", lines: lower },
      { group: "unstaged", lines: ["@@ -9 +9 @@", "+more"] },
    ] as const

    expect(commentPlace(on(3), diffs)?.row).toBe(4)
  })

  it("is told from another one with the same text by the lines around", () => {
    const one = "fn one() {\n    go();\n}\n\n"
    const two = "fn two() {\n    go();\n}\n\n"
    const comment = on(6, "", added(one, two))

    expect(label(comment, added(one, two))).toBe("line 6")
    expect(label(comment, added("// new\n", one, two))).toBe("line 7")
    expect(label(comment, added(two, one, one))).toBe("line 2")
    expect(label(comment, added(one))).toBe("these lines have changed since")
  })

  it("is known in a file of equal blocks", () => {
    const block = "{\n    go();\n}\n"

    expect(label(on(5, "", added(block, block, block)), added(block, block, block))).toBe("line 5")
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

describe("a file that was seen", () => {
  const patch = (path: string, hashes: string): string =>
    `diff --git a/${path} b/${path}\nindex ${hashes} 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`

  const review = toggleSeen(NO_REVIEW, file, diffVersion(patch("a.rs", "11..22")))

  const after = (diff: string, group: "staged" | "unstaged") =>
    followSeen(review, review.seen, diffVersions(diff, group, ["a.rs", "b.rs"]))

  it("keeps its mark while the change is the same, also when it is staged", () => {
    const both = patch("b.rs", "33..44") + patch("a.rs", "11..22")

    expect(after(both, "unstaged").seen).toEqual(review.seen)
    expect(isSeen(after(both, "staged"), { group: "staged", path: "a.rs" })).toBe(true)
    expect(isSeen(after(both, "staged"), file)).toBe(false)
  })

  it("loses its mark when the change is another one or is gone", () => {
    expect(after(patch("a.rs", "11..55"), "unstaged").seen).toEqual([])
    expect(after("", "unstaged").seen).toEqual([])
  })

  it("is judged only by what was asked about it, and a second click takes the mark away", () => {
    expect(followSeen(review, [], []).seen).toEqual(review.seen)
    expect(toggleSeen(review, file, "").seen).toEqual([])
  })

  it("is the same version before and after a new file is staged", () => {
    const staged = `diff --git a/a.rs b/a.rs\nnew file mode 100644\nindex 0000..abcd\n--- /dev/null\n+++ b/a.rs\n@@ -0,0 +1 @@\n+new\n`

    expect(diffVersion(staged)).toBe(newFileVersion("abcd"))
  })

  it("keeps its mark while comments are written and sent", () => {
    const written = keepWriting(writeText(startWriting(review, on(3)), "Why?"))

    expect(withoutSent(written, written.comments)).toEqual(review)
  })
})

it("knows a branch before and after an agent checks it out, and not by the folder it is in", () => {
  const list = (branch: string | null, branches: string[]) => ({
    path: "/repo",
    label: null,
    worktrees: [{ path: "/wt", head: "abc1234567", branch }],
    branches,
  })

  const option = repositoryOptions(list("main", ["feature", "main"]), []).at(-1)!

  const keyOf = (branch: string | null, key: string): string => reviewKey("env", [list(branch, [])], key)

  expect(keyOf("main", option.key)).toBe(keyOf("feature", "/wt"))
  expect(keyOf("main", "/wt")).not.toBe(keyOf("feature", "/wt"))
  expect(keyOf(null, "/wt")).not.toBe(keyOf("main", "/wt"))
  expect(reviewed([list(null, [])], "/wt").name).toBe("commit abc1234")
})

it("counts the comments", () => {
  expect([commentCount(1), commentCount(3)]).toEqual(["1 comment", "3 comments"])
})
