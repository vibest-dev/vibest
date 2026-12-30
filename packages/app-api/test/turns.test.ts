import { describe, expect, it } from "vitest"

import { noticeLine } from "../src/turns.ts"

describe("the folded line of a notice of vibest", () => {
  it.each([
    [
      "ses_d50584810ffepO4BGhgWZHcPdu (Pickup time) (pi) is reported blocked by its terminal runtime since 00:05",
      "Pickup time is reported blocked by its terminal runtime since 00:05",
    ],
    [
      "ses_d50584810ffepO4BGhgWZHcPdu (Pickup time (shop)) (claude) exited: signed out\n\nIts last lines",
      "Pickup time (shop) exited: signed out",
    ],
    [
      "A message to ses_d50584810ffepO4BGhgWZHcPdu (Pickup time) was not delivered: it is archived",
      "A message to Pickup time was not delivered: it is archived",
    ],
    [
      "You can now message: ses_d50584810ffepO4BGhgWZHcPdu (agent Display Desk)",
      "You can now message: agent Display Desk",
    ],
    [
      "You can now message: ses_d50584810ffepO4BGhgWZHcPdu (agent Display Desk), ses_d50584810ffepO4BGhgWZHcPdv (agent Kiln (shop))",
      "You can now message: agent Display Desk, agent Kiln (shop)",
    ],
    [
      "You can now message: ses_d50584810ffepO4BGhgWZHcPdu (agent Display Desk) (pi).",
      "You can now message: agent Display Desk.",
    ],
    ["The pull request was merged (squash)", "The pull request was merged (squash)"],
  ])("begins with the name of the agent, without its id and program", (notice, line) => {
    expect(noticeLine(notice)).toBe(line)
  })
})
