import { describe, expect, it } from "vitest"

import { archiveFailure } from "./archive-failure.ts"

describe("a failed archive", () => {
  it("names the machine whose copy of the project could not be archived", () => {
    expect(archiveFailure("mini")).toBe("Couldn't archive the project on mini")
  })

  it("calls this machine by that name, not by vibest's word for it", () => {
    expect(archiveFailure("local")).toBe("Couldn't archive the project on this machine")
  })
})
