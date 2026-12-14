import { describe, expect, it } from "vitest"

import { type ProjectGroup, projectGroups } from "../../shared/project-groups.ts"
import { LOCAL, MINI, mockState } from "../../shared/vibest-mock.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import { firstPick, releaseAction, spaceCard, stepPick, switcherCards, switchOrder } from "./switcher-cards.ts"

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

  it("does not count stopped sessions as working, blocked, or idle", () => {
    const shop = groups.find((g) => g.label === "shop")!

    const stopped: ProjectGroup = {
      ...shop,
      sessions: shop.sessions.map((s): VibestSession => ({ ...s, session: { ...s.session, state: "stopped" } })),
    }

    const [card] = switcherCards([stopped], [], [], [])

    expect(card).toMatchObject({ working: 0, blocked: 0, idle: 0 })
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
    expect(switcherCards(groups, [space], ["ant6/s2"], []).map((c) => c.key)).toEqual(["ant6/s2", ...keys])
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
