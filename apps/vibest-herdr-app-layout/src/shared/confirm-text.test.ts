import { describe, expect, it } from "vitest"

import { confirmTitle, nameList } from "./confirm-text.ts"

describe("confirm dialog text", () => {
  it("keeps a short title whole", () => {
    expect(confirmTitle("Stop", "Review docs")).toBe("Stop Review docs?")
  })

  it("cuts a long title to one line, counting wide characters twice", () => {
    expect(confirmTitle("Stop", "a".repeat(60))).toBe(`Stop ${"a".repeat(39)}…?`)
    expect(confirmTitle("Stop", "巡检发信身份会话（勿归档）：你是 cloudide1 上 abao")).toBe(
      "Stop 巡检发信身份会话（勿归档）：你是 cloudi…?",
    )
  })

  it("folds repeated names and caps the list", () => {
    expect(nameList(Array(13).fill("monitor"))).toBe("monitor ×13")
    expect(nameList(["a", "b", "b", "c", "d", "e", "f"])).toBe("a, b ×2, c, d and 2 more")
  })
})
