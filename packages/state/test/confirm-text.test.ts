import { describe, expect, it } from "vitest"

import { confirmTitle, nameList } from "../src/confirm-text.ts"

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

  it("keeps the list within the dialog width, counting wide characters twice", () => {
    const title = (n: number) => `任务${n}：检查发布流程并修复失败的测试用例`
    expect(nameList([title(1), title(2), title(3), title(4)])).toBe(`${title(1)} and 3 more`)
    expect(nameList([`${title(1)}，然后更新文档与变更说明`, title(2)])).toBe("")
  })
})
