import { describe, expect, it } from "vitest"

import { environmentOf, issueOf, LOCAL, MINI, projectOf, sessionOf } from "../fakes/vibest-mock.ts"
import { hunkLines, repositoryOptions } from "../src/changes.ts"
import {
  cancelWriting,
  chooseReviewAgent,
  type Comment,
  commentAgentName,
  commentAgentOptions,
  commentCopyText,
  commentCount,
  commentLocationLabel,
  commentOn,
  commentOnDiff,
  commentOnPassage,
  commentOnTextLines,
  commentPlace,
  commentPlaceInDiff,
  commentPlaceInDocument,
  commentPlaceInText,
  commentsMessage,
  diffVersion,
  diffVersions,
  docReviewKey,
  documentAgent,
  documentOwner,
  editComment,
  followSeen,
  forgetSentGone,
  isSeen,
  isUnsent,
  keepWriting,
  lineLabel,
  markSent,
  newFileVersion,
  NO_REVIEW,
  pullAgent,
  pullDiffLayout,
  pullLineAt,
  pullReviewKey,
  removeComment,
  resolveReviewAgent,
  reviewed,
  reviewKey,
  reviewSummaryLabel,
  shortQuote,
  splitFilePatches,
  startWriting,
  textLineOffsetsForRange,
  textLineRangeForOffsets,
  toggleSeen,
  unsentComments,
  writeText,
} from "../src/comments.ts"
import type { ProjectGroup } from "../src/project-groups.ts"
import { sessionKey, type VibestState } from "../src/vibest-model.ts"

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
  it("has the words of the desktop client for branches, pull requests, and Markdown documents", () => {
    const comment = on(2, "Keep the old name.")

    expect(
      commentsMessage({ kind: "branch", branch: "feature", folder: "/srv/web" }, [
        { comment, place: { kind: "line", group: "unstaged", line: { side: "old", number: 4 }, row: 2 } },
      ]),
    ).toBe(
      "Please go through these comments on the changes of feature in /srv/web.\n\na.rs, old line 4:\n```diff\n-    old();\n```\nKeep the old name.\n",
    )

    const pullComment = { ...commentOnDiff("app/cart.go", lines, 3)!, text: "Use subtotal before tax." }

    expect(
      commentsMessage({ kind: "pull", number: 31, title: "Include discounts", head: "fix/cart" }, [
        { comment: pullComment, place: { kind: "line", group: null, line: { side: "new", number: 2 }, row: 3 } },
      ]),
    ).toBe(
      "Please go through these comments on pull request #31 (Include discounts) on fix/cart.\n\napp/cart.go, line 2:\n```diff\n+    new();\n```\nUse subtotal before tax.\n",
    )
  })

  it("says so when the line is nowhere any more, and its fence is longer than one in the line", () => {
    const comment = on(1, "Why?", added("```ts\n"))

    expect(
      commentsMessage({ kind: "branch", branch: "main", folder: "/srv/web" }, [{ comment, place: null }]),
    ).toContain("\na.rs, these lines have changed since:\n````diff\n+```ts\n````\nWhy?\n")
  })
})

it("names a line by its number after the change, a removed one by its old number", () => {
  expect(
    [2, 3, 4].map((index) => {
      const { anchor } = on(index)

      return lineLabel(anchor.kind === "line" ? anchor.line : null)
    }),
  ).toEqual(["old line 2", "line 2", "line 3"])
  expect(commentOn(file, lines, 0)).toBeNull()
})

describe("the place of a comment", () => {
  const lower = ["@@ -1,4 +1,5 @@", "+// new", ...lines.slice(1)]

  it("follows its line until it changes", () => {
    const comment = on(3)

    expect(label(comment, lines)).toBe("line 2")
    expect(commentPlace(comment, [{ group: "unstaged", lines: lower }])).toEqual({
      kind: "line",
      group: "unstaged",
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

describe("pull request diffs", () => {
  const multi = [
    "diff --git a/app/cart.go b/app/cart.go",
    "--- a/app/cart.go",
    "+++ b/app/cart.go",
    "@@ -1,2 +1,3 @@",
    " package app",
    "-var total = 1",
    "+var total = 2",
    "+var free = total >= 25",
    "diff --git a/app/cart_test.go b/app/cart_test.go",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/app/cart_test.go",
    "@@ -0,0 +1,1 @@",
    "+package app",
    "",
  ].join("\n")

  it("splits multi-file pull patches, maps flat rows to files, and locates diff comments", () => {
    const split = splitFilePatches(multi)

    expect(split.map((each) => each.path)).toEqual(["app/cart.go", "app/cart_test.go"])

    const layout = pullDiffLayout(multi)

    expect(layout.files).toHaveLength(2)
    expect(layout.diff.rows[0]).toEqual({ kind: "file", text: "app/cart.go" })

    const hit = pullLineAt(layout.files, layout.files[0]!.startRow + 3)!

    expect(hit.file.path).toBe("app/cart.go")
    expect(hit.lineIndex).toBe(3)

    const comment = { ...commentOnDiff(hit.file.path, hit.file.lines, hit.lineIndex)!, text: "Clamp to zero." }
    const place = commentPlaceInDiff(comment, hit.file.lines)!

    expect(place).toEqual({ kind: "line", group: null, line: { side: "new", number: 2 }, row: 3 })
    expect(commentLocationLabel(comment, place, true)).toBe("app/cart.go, line 2")
    expect(commentLocationLabel(comment, place, false)).toBe("line 2")
  })

  it("canonicalizes pull request review keys across sub-paths and fragments", () => {
    expect(pullReviewKey("https://github.com/acme/vibest/pull/31/files#diff-1")).toBe("pull\0acme/vibest#31")
    expect(pullReviewKey("https://github.com/acme/vibest/pull/31")).toBe("pull\0acme/vibest#31")
  })
})

describe("Markdown passage comments", () => {
  const doc = "# Plan\n\nKeep the checkout button visible.\n\nKeep the checkout button visible at the bottom.\n"
  const needle = "Keep the checkout button visible."
  const start = doc.indexOf(needle)
  const end = start + needle.length

  it("follows its passage across edits above, detects changed passages, and formats the document message", () => {
    const comment = {
      ...commentOnPassage("plan.md", needle, { start, end }, doc)!,
      text: "Make it sticky on phones too.",
    }

    expect(commentPlaceInDocument(comment, doc)).toEqual({ kind: "passage", start, end })

    const shifted = `Intro paragraph.\n\n${doc}`
    const moved = commentPlaceInDocument(comment, shifted)!

    expect(moved).toEqual({ kind: "passage", start: start + 18, end: end + 18 })
    expect(commentPlaceInDocument(comment, doc.replace("checkout button visible.", "pay button hidden."))).toBeNull()

    expect(commentLocationLabel(comment, moved, true)).toBe("plan.md, “Keep the checkout button visible.”")
    expect(commentLocationLabel(comment, moved, false)).toBe("“Keep the checkout button visible.”")
    expect(commentLocationLabel(comment, null, true)).toBe("plan.md, this passage has changed since")
    expect(commentLocationLabel(comment, null, false)).toBe("this passage has changed since")

    expect(commentsMessage({ kind: "document", path: "/work/plan.md" }, [{ comment, place: moved }])).toBe(
      "Please go through these comments on /work/plan.md.\n\nplan.md:\n> Keep the checkout button visible.\nMake it sticky on phones too.\n",
    )

    expect(commentsMessage({ kind: "document", path: "/work/plan.md" }, [{ comment, place: null }])).toContain(
      "\nplan.md, this passage has changed since:\n> Keep the checkout button visible.\n",
    )
  })

  it("shortens long quotes and formats document review keys", () => {
    expect(shortQuote("Short\n  words")).toBe("Short words")
    expect(shortQuote("One two three four five six seven eight nine ten eleven")).toBe(
      "One two three four five six seven eight…",
    )
    expect(docReviewKey({ on: null, path: "/work/README.md" })).toBe("doc\0\0/work/README.md")
    expect(docReviewKey({ on: "mac-mini", path: "/work/README.md" })).toBe("doc\0mac-mini\0/work/README.md")
  })
})

describe("writing, editing, removing, and sending", () => {
  const texts = (comments: readonly Comment[]): string[] => comments.map(({ text }) => text)

  it("keeps the words of an open comment when another line is pressed", () => {
    const first = writeText(startWriting(NO_REVIEW, on(4)), " Second ")
    const next = startWriting(first, on(3))

    expect(texts(next.comments)).toEqual(["Second"])
    expect(next.writing?.text).toBe("")
    expect(texts(keepWriting(writeText(next, "First")).comments)).toEqual(["First", "Second"])
  })

  it("edits, removes, drops blank edits without deleting kept comments, and leaves a comment when cancelled", () => {
    const review = keepWriting(writeText(startWriting(NO_REVIEW, on(3)), "Why?"))
    const id = review.comments[0]!.id
    const again = editComment(review, id)

    expect(texts(again.comments)).toEqual(["Why?"])
    expect(texts(keepWriting(writeText(again, "Why this?")).comments)).toEqual(["Why this?"])
    expect(texts(cancelWriting(writeText(again, "Why this?")).comments)).toEqual(["Why?"])
    expect(texts(keepWriting(writeText(again, " ")).comments)).toEqual(["Why?"])
    expect(keepWriting(writeText(again, " ")).writing).toBeNull()
    expect(texts(startWriting(writeText(again, " "), on(4)).comments)).toEqual(["Why?"])
    expect(removeComment(again, id)).toEqual(NO_REVIEW)
  })

  it("keeps sent comments marked Sent and sends a comment again only after it is edited", () => {
    const review = keepWriting(writeText(startWriting(NO_REVIEW, on(3)), "Why?"))
    const went = unsentComments(review)
    const sent = markSent(review, went)

    expect(sent.comments).toHaveLength(1)
    expect(isUnsent(sent.comments[0]!)).toBe(false)
    expect(unsentComments(sent)).toEqual([])
    expect(reviewSummaryLabel(sent.comments)).toBe("1 comment sent")

    const edited = keepWriting(writeText(editComment(sent, sent.comments[0]!.id), "Why this name?"))

    expect(isUnsent(edited.comments[0]!)).toBe(true)
    expect(unsentComments(edited)).toHaveLength(1)
    expect(reviewSummaryLabel(edited.comments)).toBe("1 comment")
    expect(isUnsent(markSent(edited, went).comments[0]!)).toBe(true)
  })
})

describe("files that left the changes", () => {
  it("takes their sent comments, not the unsent ones, and not working ones on a branch read without a folder", () => {
    const first = keepWriting(startWriting(NO_REVIEW, on(1, "Why?")))
    const review = keepWriting(startWriting(markSent(first, first.comments), on(2, "Still open")))

    const texts = (folder: boolean, files: string[]) =>
      forgetSentGone(review, new Set(files), folder).comments.map((comment) => comment.text)

    expect(texts(true, [])).toEqual(["Still open"])
    expect(texts(true, ["a.rs"])).toHaveLength(2)
    expect(texts(false, [])).toHaveLength(2)
  })
})

describe("recipient agent resolution", () => {
  const main = sessionOf({
    environmentId: LOCAL,
    sessionId: "ses_1",
    projectId: "prj_1",
    title: "Main",
    agent: "coordinator",
    directory: "/repo",
    activeAt: 1000,
    branch: "main",
  })

  const worker = sessionOf({
    environmentId: LOCAL,
    sessionId: "ses_2",
    projectId: "prj_1",
    title: "Cart",
    agent: "helper",
    directory: "/trees/cart",
    activeAt: 2000,
    branch: "fix/cart",
  })

  const remoteDup = sessionOf({
    environmentId: MINI,
    sessionId: "ses_3",
    projectId: "prj_remote",
    title: "Main",
    agent: "coordinator",
    directory: "/remote/repo",
    activeAt: 3000,
    branch: "main",
  })

  const group: ProjectGroup = {
    key: "github.com/acme/shop",
    label: "shop",
    name: "shop",
    machine: null,
    members: [
      {
        environmentId: LOCAL,
        label: null,
        machine: null,
        project: projectOf({ projectId: "prj_1", environmentId: LOCAL, directory: "/repo" }),
      },
      {
        environmentId: MINI,
        label: "mac-mini",
        machine: "mac-mini",
        project: projectOf({ projectId: "prj_remote", environmentId: MINI, directory: "/remote/repo" }),
      },
    ],
    tops: [main],
    sessions: [worker, main, remoteDup],
  }

  const state: VibestState = {
    note: "",
    localEnvironmentId: LOCAL,
    localKind: null,
    environments: [environmentOf(MINI, "mac-mini", "connected")],
    projects: group.members.map((m) => m.project),
    sessions: group.sessions,
  }

  it("picks branch worker for pull requests and issue/worktree writer for documents", () => {
    expect(pullAgent(group, "fix/cart", null)?.session.sessionId).toBe("ses_2")
    expect(pullAgent(group, "other-branch", null)?.session.sessionId).toBe("ses_1")
    expect(pullAgent(group, "", null)?.session.sessionId).toBe("ses_1")

    const issue = issueOf(7, "in_progress", {
      title: "Plan cart",
      artifacts: ["artifacts/plan.md"],
      sessions: [{ environmentId: LOCAL, sessionId: "ses_2" }],
    })

    const artifact = {
      path: "/home/.vibest/projects/prj_1/artifacts/plan.md",
      on: null,
      project: { directory: "/home/.vibest/projects/prj_1", label: "shop" },
    }

    expect(documentAgent(group, [issue], artifact, LOCAL)?.session.sessionId).toBe("ses_2")
    expect(
      documentAgent(group, [issue], { path: "/home/.vibest/projects/prj_1/artifacts/plan.md", on: null }, LOCAL)
        ?.session.sessionId,
    ).toBe("ses_2")
    expect(documentAgent(group, [], { path: "/trees/cart/README.md", on: null }, LOCAL)?.session.sessionId).toBe(
      "ses_2",
    )
    expect(
      documentAgent(
        group,
        [],
        {
          path: "/home/.vibest/projects/prj_1/notes.md",
          on: null,
          project: { directory: "/home/.vibest/projects/prj_1", label: "shop" },
        },
        LOCAL,
      )?.session.sessionId,
    ).toBe("ses_1")
    expect(
      documentOwner([group], null, { path: "/trees/cart/README.md", on: null }, LOCAL)?.member?.environmentId,
    ).toBe(LOCAL)
  })

  it("honors an explicitly chosen recipient and disambiguates duplicate session names by machine", () => {
    const picked = chooseReviewAgent(NO_REVIEW, sessionKey(worker.session))

    expect(resolveReviewAgent(group.sessions, picked.agent, main)?.session.sessionId).toBe("ses_2")
    expect(resolveReviewAgent(group.sessions, `${LOCAL}:ses_gone`, main)).toBeNull()
    expect(commentAgentName(group.sessions, state, worker)).toEqual({ name: "Cart", machine: null })
    expect(commentAgentName(group.sessions, state, main)).toEqual({ name: "Main", machine: "This computer" })
    expect(commentAgentName(group.sessions, state, remoteDup)).toEqual({ name: "Main", machine: "mac-mini" })

    const opts = commentAgentOptions(group.sessions, state, sessionKey(main.session), sessionKey(main.session), 5000)

    expect(opts.find((o) => o.key === sessionKey(main.session))).toMatchObject({
      name: "Main",
      chosen: true,
      hint: "This computer · Active now · Open",
    })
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
    const sent = markSent(written, written.comments)

    expect(sent.seen).toEqual(review.seen)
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
  expect(reviewed([list("main", ["feature", "main"])], option.key)).toEqual({ id: "/repo#feature", name: "feature" })
  expect(reviewed([{ ...list("main", ["feature", "main"]), label: "shop" }], option.key)).toEqual({
    id: "/repo#feature",
    name: "shop · feature",
  })
})

it("counts the comments", () => {
  expect([commentCount(1), commentCount(3)]).toEqual(["1 comment", "3 comments"])
})

describe("text file line comments", () => {
  const log = [
    "09:41:10  info   starting build",
    "09:41:10  info   reading pricing.json",
    "09:41:11  info   rendering /",
    "09:41:11  info   rendering /pricing",
    '09:41:12  error  /pricing: price of "Team" is missing',
    "09:41:12  error  1 page was left out",
    "09:41:12  info   done",
    "",
  ].join("\n")

  it("follows text lines, shifts on edits above, marks changed lines, and formats messages", () => {
    const multi: Comment = {
      ...commentOnTextLines("build.log", { start: 5, end: 6 }, log)!,
      text: "Why did this not stop the build?",
    }

    const place = commentPlaceInText(multi, log, null)

    expect(place).toEqual({ kind: "text-lines", start: 5, end: 6 })
    expect(commentLocationLabel(multi, place, true)).toBe("build.log, lines 5-6")
    expect(commentLocationLabel(multi, place, false)).toBe("lines 5-6")
    expect(commentCopyText(multi)).toBe(
      '09:41:12  error  /pricing: price of "Team" is missing\n09:41:12  error  1 page was left out',
    )
    expect(commentsMessage({ kind: "document", path: "/work/artifacts/build.log" }, [{ comment: multi, place }])).toBe(
      [
        "Please go through these comments on /work/artifacts/build.log.",
        "",
        "build.log, lines 5-6:",
        '> 09:41:12  error  /pricing: price of "Team" is missing',
        "> 09:41:12  error  1 page was left out",
        "Why did this not stop the build?",
        "",
      ].join("\n"),
    )

    const single: Comment = {
      ...commentOnTextLines("build.log", { start: 5, end: 5 }, log)!,
      text: "Fail fast on missing prices.",
    }

    const onePlace = commentPlaceInText(single, log, null)

    expect(onePlace).toEqual({ kind: "text-lines", start: 5, end: 5 })
    expect(commentLocationLabel(single, onePlace, true)).toBe("build.log, line 5")
    expect(commentLocationLabel(single, onePlace, false)).toBe("line 5")
    expect(
      commentsMessage({ kind: "document", path: "/work/artifacts/build.log" }, [{ comment: single, place: onePlace }]),
    ).toBe(
      [
        "Please go through these comments on /work/artifacts/build.log.",
        "",
        "build.log, line 5:",
        '> 09:41:12  error  /pricing: price of "Team" is missing',
        "Fail fast on missing prices.",
        "",
      ].join("\n"),
    )

    const shifted = `09:41:09  info   cache warm\n${log}`

    expect(commentPlaceInText(multi, shifted, null)).toEqual({ kind: "text-lines", start: 6, end: 7 })

    const edited = log.replace("1 page was left out", "0 pages left out")

    expect(commentPlaceInText(multi, edited, null)).toBeNull()
    expect(commentLocationLabel(multi, null, true)).toBe("build.log, this passage has changed since")
    expect(commentLocationLabel(multi, null, false)).toBe("this passage has changed since")
    expect(
      commentsMessage({ kind: "document", path: "/work/artifacts/build.log" }, [{ comment: multi, place: null }]),
    ).toBe(
      [
        "Please go through these comments on /work/artifacts/build.log.",
        "",
        "build.log, this passage has changed since:",
        '> 09:41:12  error  /pricing: price of "Team" is missing',
        "> 09:41:12  error  1 page was left out",
        "Why did this not stop the build?",
        "",
      ].join("\n"),
    )
  })

  it("preserves indentation and blank lines verbatim in quotes", () => {
    const code = "fn a() {\n    first();\n\n    second();\n}\n"
    const comment: Comment = { ...commentOnTextLines("lib.rs", { start: 2, end: 4 }, code)!, text: "Combine these." }
    const place = commentPlaceInText(comment, code, null)

    expect(place).toEqual({ kind: "text-lines", start: 2, end: 4 })
    expect(commentsMessage({ kind: "document", path: "/work/lib.rs" }, [{ comment, place }])).toBe(
      [
        "Please go through these comments on /work/lib.rs.",
        "",
        "lib.rs, lines 2-4:",
        ">     first();",
        ">",
        ">     second();",
        "Combine these.",
        "",
      ].join("\n"),
    )
  })

  it("disambiguates repeated lines with surrounding context and keeps saturated runs anchored", () => {
    const repeated = ["alpha", "dup", "dup", "dup", "beta", "dup", "dup", "dup", "gamma"].join("\n")
    const second = commentOnTextLines("dup.log", { start: 6, end: 6 }, repeated)!

    expect(commentPlaceInText(second, repeated, null)).toEqual({ kind: "text-lines", start: 6, end: 6 })
    expect(commentPlaceInText(second, `header\n${repeated}`, null)).toEqual({ kind: "text-lines", start: 7, end: 7 })

    const run = Array.from({ length: 100 }, () => "same").join("\n")
    const at35 = commentOnTextLines("same.log", { start: 35, end: 35 }, run)!

    expect(commentPlaceInText(at35, run, null)).toEqual({ kind: "text-lines", start: 35, end: 35 })

    const changed35 = run
      .split("\n")
      .map((line, i) => (i === 34 ? "different" : line))
      .join("\n")

    expect(commentPlaceInText(at35, changed35, null)).toBeNull()
    expect(commentLocationLabel(at35, commentPlaceInText(at35, changed35, null), true)).toBe(
      "same.log, this passage has changed since",
    )

    const diffRun = ["@@ -0,0 +1,100 @@", ...Array.from({ length: 100 }, () => "+same")]
    const diffAt35 = commentOnDiff("same.log", diffRun, 35)!

    expect(commentPlaceInDiff(diffAt35, diffRun)?.line).toEqual({ side: "new", number: 35 })

    const diffChanged35 = diffRun.map((line, i) => (i === 35 ? "+different" : line))

    expect(commentPlaceInDiff(diffAt35, diffChanged35)).toBeNull()
    expect(commentLocationLabel(diffAt35, commentPlaceInDiff(diffAt35, diffChanged35), true)).toBe(
      "same.log, these lines have changed since",
    )
  })

  it("maps UTF-16 editor selection ranges to inclusive line numbers and back", () => {
    const sample = "first\nsecond\nthird\nfourth\n"

    expect(textLineRangeForOffsets(sample, { start: 6, end: 12 })).toEqual({ start: 2, end: 2 })
    expect(textLineRangeForOffsets(sample, { start: 6, end: 13 })).toEqual({ start: 2, end: 2 })
    expect(textLineRangeForOffsets(sample, { start: 6, end: 19 })).toEqual({ start: 2, end: 3 })
    expect(textLineRangeForOffsets(sample, { start: 8, end: 15 })).toEqual({ start: 2, end: 3 })
    expect(textLineRangeForOffsets(sample, { start: 5, end: 12 })).toEqual({ start: 2, end: 2 })
    expect(textLineRangeForOffsets(sample, { start: 6, end: 6 })).toBeNull()
    expect(textLineRangeForOffsets(sample, { start: 5, end: 6 })).toBeNull()

    const crlf = "first\r\nsecond\r\nthird\r\n"

    expect(textLineRangeForOffsets(crlf, { start: 7, end: 15 })).toEqual({ start: 2, end: 2 })
    expect(textLineOffsetsForRange(crlf, { start: 2, end: 3 })).toEqual({ start: 7, end: 20 })
    expect(textLineOffsetsForRange(sample, { start: 2, end: 3 })).toEqual({ start: 6, end: 18 })
  })
})
