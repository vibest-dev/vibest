import { expect, it } from "vitest"

import { Commenting } from "./commenting.ts"

const textarea = () => {
  const changed: ((e: Record<string, never>, cx: { notify: () => void }) => void)[] = []
  let text = ""

  return {
    set_auto_grow: () => {},
    focus: () => {},
    release: () => {},
    on: (event: string, handler: (e: Record<string, never>, cx: { notify: () => void }) => void) => {
      if (event === "change") changed.push(handler)
    },
    value: () => text,
    set_value: (value: string) => {
      text = value
      changed.forEach((handler) => handler({}, { notify: () => {} }))
    },
  }
}

it("does not say copied when a line with a comment is opened again", () => {
  const words = textarea()
  const commenting = new Commenting(words as never, () => {})

  commenting.show("main")
  commenting.look({ file: { group: "unstaged", path: "a.txt" }, lines: ["@@ -0,0 +1 @@", "+pear"] })
  commenting.press(1)
  commenting.copied = true
  words.set_value("Why?")
  expect(commenting.copied).toBe(true)

  commenting.keep()
  commenting.press(1)
  expect(words.value()).toBe("Why?")
  expect(commenting.copied).toBe(false)
})

it("groups line marks, drops blank edits without deleting kept comments, and notifies when closing a draft on a header", () => {
  const words = textarea()
  const commenting = new Commenting(words as never, () => {})

  commenting.show("feature")
  commenting.look({ file: { group: "unstaged", path: "a.txt" }, lines: ["@@ -0,0 +1,2 @@", "+pear", "+plum"] })
  expect(commenting.press(1)).toBe(true)
  words.set_value("Keep pear")
  expect(commenting.press(2)).toBe(true)

  const marks = commenting.marks()

  expect(marks.marked).toBe(2)
  expect(marks.notes.get(1)?.map((item) => item.comment.text)).toEqual(["Keep pear"])
  expect(marks.notes.has(2)).toBe(false)

  expect(commenting.press(0)).toBe(true)
  expect(commenting.review.writing).toBeNull()

  commenting.press(1)
  words.set_value("   ")
  commenting.press(2)
  expect(commenting.review.comments.map((each) => each.text)).toEqual(["Keep pear"])
})
