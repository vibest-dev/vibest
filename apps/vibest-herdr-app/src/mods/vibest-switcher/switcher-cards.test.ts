import { describe, expect, it } from "vitest"

import { projectGroups } from "../../shared/project-groups.ts"
import { mockState } from "../../shared/vibest-mock.ts"
import { firstPick, stepPick, switcherCards, switchOrder } from "./switcher-cards.ts"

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
    expect(firstPick(4, true, false)).toBe(1)
  })

  it("selects the most recent project from a plain space, and the last card going backwards", () => {
    expect(firstPick(4, false, false)).toBe(0)
    expect(firstPick(4, true, true)).toBe(3)
    expect(firstPick(1, true, false)).toBe(0)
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
      [
        { sessionId: "p-shop-entry", reply: { id: "a", created: NOW - 2, reply: "old" } },
        {
          sessionId: "p-shop-checkout-page-copy",
          reply: { id: "b", created: NOW - 1, reply: "\n one\ntwo\n\nthree\nfour" },
        },
        { sessionId: "elsewhere", reply: { id: "c", created: NOW, reply: "not this project" } },
      ],
    )

    expect(card).toEqual({
      key: shop.key,
      label: "shop",
      working: 0,
      blocked: 1,
      idle: 1,
      latest: "Checkout page copy",
      reply: "one\ntwo\nthree",
    })
  })
})
