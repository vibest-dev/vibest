import { describe, expect, it } from "vitest"

import { LOCAL, MINI, mockState } from "../fakes/vibest-mock.ts"
import { projectGroups } from "../src/project-groups.ts"
import {
  firstPick,
  releaseAction,
  spaceCard,
  stepPick,
  switcherCard,
  switcherCards,
  switchOrder,
} from "../src/switcher.ts"

const NOW = 1_800_000_000_000
const groups = projectGroups(mockState(NOW))
const keys = groups.map((g) => g.key)

describe("switchOrder", () => {
  it("puts recently opened projects first, most recent first, then the rest in sidebar order", () => {
    const recent = [keys[2]!, "gone", keys[0]!]

    expect(switchOrder(groups, recent).map((g) => g.key)).toEqual([
      keys[2],
      keys[0],
      ...keys.filter((k) => k !== keys[2] && k !== keys[0]),
    ])
  })
})

describe("firstPick", () => {
  it("selects the previous project when a project is shown, so a quick Ctrl+Tab goes back", () => {
    expect(firstPick(["a", "b", "c", "d"], "a", false)).toBe(1)
  })

  it("selects the most recent place when the shown one is not first, and the last card going backwards", () => {
    expect(firstPick(["a", "b", "c", "d"], "elsewhere", false)).toBe(0)
    expect(firstPick(["a", "b", "c", "d"], "a", true)).toBe(3)
    expect(firstPick(["a"], "a", false)).toBe(0)
  })
})

describe("stepPick", () => {
  it("wraps at both ends", () => {
    expect(stepPick(3, 4, 1)).toBe(0)
    expect(stepPick(0, 4, -1)).toBe(3)
    expect(stepPick(1, 4, 6)).toBe(3)
    expect(stepPick(0, 0, 1)).toBe(0)
  })
})

describe("switcherCards", () => {
  it("counts sessions by state and shows the newest session and the first lines of the newest reply", () => {
    const shop = groups.find((g) => g.label === "shop")!

    const [card] = switcherCards(
      [shop],
      [],
      [],
      [
        { environmentId: LOCAL, sessionId: "p-shop-entry", reply: { id: "a", created: NOW - 2, reply: "old" } },
        {
          environmentId: LOCAL,
          sessionId: "p-shop-checkout-page-copy",
          reply: { id: "b", created: NOW - 1, reply: "\n one\ntwo\n\nthree\nfour" },
        },
        { environmentId: MINI, sessionId: "p-shop-entry", reply: { id: "d", created: NOW, reply: "not this owner" } },
        { environmentId: LOCAL, sessionId: "elsewhere", reply: { id: "c", created: NOW, reply: "not this project" } },
      ],
    )

    expect(card).toEqual({
      kind: "Project",
      key: shop.key,
      label: "shop",
      machine: "This computer",
      working: 0,
      blocked: 1,
      idle: 1,
      latest: "Checkout page copy",
      reply: "one\ntwo\nthree…",
    })
  })

  it("lists spaces after projects, with their machine, and orders both by what was used last", () => {
    const space = {
      id: "ant6/s2",
      name: "memory",
      machine: "ant6",
      branch: "main",
      tabs: [{ status: "working" }, { status: "done" }, { status: null }],
    }

    expect(spaceCard(space)).toEqual({
      kind: "Space",
      key: "ant6/s2",
      label: "memory",
      machine: "ant6",
      working: 1,
      blocked: 0,
      idle: 1,
      latest: "main",
      reply: null,
    })
    expect(spaceCard({ ...space, machine: null }).machine).toBe("This computer")
    expect(switcherCards(groups, [space], [], []).map((c) => c.key)).toEqual([...keys, "ant6/s2"])
    expect(switcherCards(groups, [space], ["ant6/s2"], []).map((c) => c.key)).toEqual(["ant6/s2", ...keys])
  })

  it("lists every machine of a multi-machine project and counts working sessions across them", () => {
    const vibest = groups.find((g) => g.key === "github.com/acme/vibest")!

    expect(switcherCard(vibest, [])).toEqual({
      kind: "Project",
      key: "github.com/acme/vibest",
      label: "acme/vibest",
      machine: "This computer, mac-mini",
      working: 3,
      blocked: 0,
      idle: 2,
      latest: "Plan the release",
      reply: null,
    })
  })

  it("says the machine of a project called like one here once", () => {
    const vibest = groups.find((g) => g.key === "github.com/acme/vibest")!
    const far = { ...vibest, label: "vibest · mac-mini", members: vibest.members.slice(1) }

    expect(switcherCard(far, [])).toMatchObject({ label: "vibest", machine: "mac-mini" })
  })

  it("shows zero counts and no latest session or reply for a project without sessions", () => {
    const vibest = groups.find((g) => g.key === "github.com/acme/vibest")!

    expect(switcherCard({ ...vibest, members: vibest.members.slice(1), sessions: [] }, [])).toEqual({
      kind: "Project",
      key: "github.com/acme/vibest",
      label: "acme/vibest",
      machine: "mac-mini",
      working: 0,
      blocked: 0,
      idle: 0,
      latest: null,
      reply: null,
    })
  })
})

describe("releaseAction", () => {
  it("commits a Ctrl release while the window stays active", () => {
    expect(releaseAction(false, true, true, false)).toBe("commit")
  })

  it("closes without switching when the window loses focus, and a later mouse move does not commit the stale pick", () => {
    expect(releaseAction(true, false, true, false)).toBe("dismiss")
    expect(releaseAction(false, true, true, true)).toBe("dismiss")
  })

  it("does not close before the window has been active, and holds while Ctrl is down", () => {
    expect(releaseAction(true, false, false, false)).toBe("hold")
    expect(releaseAction(true, true, true, false)).toBe("hold")
  })
})
