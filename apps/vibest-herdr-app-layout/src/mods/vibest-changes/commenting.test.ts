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
