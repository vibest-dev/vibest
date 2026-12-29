import { LOCAL } from "@vibest/state/fakes/vibest-mock"
import { ChooserState, type HostOption } from "@vibest/state/folder-chooser"
import { describe, expect, it } from "vitest"

import { enterOutcome, leftOutcome, rightOutcome, stepDownKey, stepUpKey, typeaheadKey } from "./keys.ts"

const host: HostOption = {
  environmentId: LOCAL,
  label: "This Mac",
  isLocal: true,
  iconMachine: null,
  offline: null,
}

describe("vibest-add-project keyboard navigation", () => {
  it("steps from likely repos straight to the opened folder, expands/collapses with Left/Right, and jumps by letters", () => {
    const chooser = new ChooserState(true)
    const projects = new Set(["/Users/sam/code/shop"])

    chooser.beginHost(host, "/Users/sam/code/shop")
    chooser.onHomeLoaded(
      LOCAL,
      {
        directory: "/Users/sam",
        userHome: "/Users/sam",
        data: [
          { name: "alpha", repository: false },
          { name: "code", repository: false },
          { name: "zeta", repository: true },
        ],
      },
      "/Users/sam/code/shop",
      projects,
      "",
    )
    chooser.onDirLoaded(
      LOCAL,
      "/Users/sam/code",
      { kind: "loaded", entries: [{ name: "kiln", repository: true }] },
      projects,
      "",
    )
    chooser.onSuggestions(LOCAL, { kind: "loaded", dirs: ["/Users/sam/work/near-repo"] })

    const listed = chooser.list("", projects, [])

    expect(stepDownKey(listed, null, "h:/Users/sam/code")).toBe("t:/Users/sam/work/near-repo")
    expect(stepDownKey(listed, "t:/Users/sam/work/near-repo", "h:/Users/sam/code")).toBe("h:/Users/sam/code")
    expect(stepUpKey(listed, "t:/Users/sam/work/near-repo")).toBe("field")

    expect(rightOutcome(listed, "h:/Users/sam/alpha")).toEqual({ kind: "open", key: "h:/Users/sam/alpha" })
    expect(rightOutcome(listed, "h:/Users/sam/code")).toEqual({ kind: "mark", key: "h:/Users/sam/code/kiln" })
    expect(leftOutcome(listed, "h:/Users/sam/code/kiln")).toEqual({ kind: "mark", key: "h:/Users/sam/code" })
    expect(leftOutcome(listed, "h:/Users/sam/code")).toEqual({ kind: "close", key: "h:/Users/sam/code" })

    expect(typeaheadKey(listed, "h:/Users/sam/alpha", "z")).toBe("h:/Users/sam/zeta")

    chooser.mark = "h:/Users/sam/alpha"
    expect(enterOutcome(chooser.list("", projects, []), chooser.mark)).toEqual({
      kind: "open",
      key: "h:/Users/sam/alpha",
    })

    chooser.mark = "h:/Users/sam/zeta"
    const repoList = chooser.list("", projects, [])
    expect(enterOutcome(repoList, chooser.mark)).toMatchObject({
      kind: "submit",
      action: { verb: "Add", name: "zeta" },
    })
  })
})
