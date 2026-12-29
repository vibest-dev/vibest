import { describe, expect, it } from "vitest"

import { chosenColor } from "./chosen-color.ts"

describe("the colour of what is chosen", () => {
  it("is Vibest's own where a theme names the ground for it, and the theme's everywhere else", () => {
    expect(chosenColor("#ffffff", "#FFFFFF", true)).toBe("#0000000f")
    expect(chosenColor("#141414", "#141414", false)).toBe("#ffffff14")
    expect(chosenColor("#ffffff", "#eeeeee", true)).toBe("#eeeeee")
  })
})
