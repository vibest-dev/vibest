import { expect, it } from "vitest"

import {
  cardClosed,
  cardEntered,
  cardExpired,
  cardShown,
  cardSwitch,
  NO_CARD,
  rowEntered,
  rowLeft,
  sidebarLeft,
} from "./row-card.ts"

it("keeps a clicked row's card closed until the pointer was on another row or left the sidebar", () => {
  const clicked = cardClosed(rowEntered(NO_CARD, "a"))

  expect(rowEntered(clicked, "a").open).toBeNull()
  expect(rowEntered(cardClosed(clicked), "a").open).toBeNull()
  expect(rowEntered(rowEntered(clicked, "b"), "a").open).toBe("a")
  expect(rowEntered(sidebarLeft(clicked), "a").open).toBe("a")
})

it("keeps an open card while the pointer only crosses another row, and switches when it rests there", () => {
  const shown = cardShown(rowEntered(NO_CARD, "a"), "a")
  const crossed = rowEntered(shown, "b")

  expect(crossed).toMatchObject({ open: "a", shown: true, pending: "b" })
  expect(rowLeft(crossed, "b")).toMatchObject({ open: "a", shown: true, pending: null })
  expect(cardEntered(crossed, "a")).toMatchObject({ open: "a", shown: true, pending: null })
  expect(cardSwitch(crossed, "b")).toMatchObject({ open: "b", shown: false, pending: null })
  expect(cardExpired(crossed, "a")).toMatchObject({ open: "b", shown: false, pending: null })
})
