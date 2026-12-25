import { describe, expect, it } from "vitest"

import { compareBase } from "../src/git-refs.ts"

describe("base to compare commits against", () => {
  it("is origin's default branch, also beside a local main, which is as old as the last pull", () => {
    expect(
      compareBase(
        "refs/heads/main\t\nrefs/remotes/origin/HEAD\trefs/remotes/origin/trunk\nrefs/remotes/origin/main\t\n",
      ),
    ).toBe("origin/trunk")
    expect(compareBase("refs/heads/main\t\nrefs/remotes/origin/main\t\n")).toBe("origin/main")
  })

  it("is local main when there is no origin", () => {
    expect(compareBase("refs/heads/main\t\n")).toBe("main")
  })

  it("is missing when neither exists", () => {
    expect(compareBase("")).toBe(null)
  })
})
