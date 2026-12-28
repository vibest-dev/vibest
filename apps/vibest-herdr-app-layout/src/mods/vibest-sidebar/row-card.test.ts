import { expect, it } from "vitest"

import { cardClosed, NO_CARD, rowEntered, sidebarLeft } from "./row-card.ts"

it("keeps a clicked row's card closed until the pointer was on another row or left the sidebar", () => {
  const clicked = cardClosed(rowEntered(NO_CARD, "a"))

  expect(rowEntered(clicked, "a").open).toBeNull()
  expect(rowEntered(cardClosed(clicked), "a").open).toBeNull()
  expect(rowEntered(rowEntered(clicked, "b"), "a").open).toBe("a")
  expect(rowEntered(sidebarLeft(clicked), "a").open).toBe("a")
})
