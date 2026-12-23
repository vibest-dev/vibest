import { describe, expect, it } from "vitest"

import { compareBase } from "../src/git-refs.ts"

describe("base to compare commits against", () => {
  it("is local main when there is one", () => {
    expect(compareBase("refs/heads/main\t\nrefs/remotes/origin/main\t\n")).toBe("main")
  })

  it("is origin's default branch when there is no local main, as in a project created on a feature branch", () => {
    expect(compareBase("refs/remotes/origin/HEAD\trefs/remotes/origin/trunk\nrefs/remotes/origin/main\t\n")).toBe(
      "origin/trunk",
    )
    expect(compareBase("refs/remotes/origin/main\t\n")).toBe("origin/main")
  })

  it("is missing when neither exists", () => {
    expect(compareBase("")).toBe(null)
  })
})
