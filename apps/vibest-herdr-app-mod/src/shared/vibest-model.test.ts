import { describe, expect, it } from "vitest"

import { cannotWatch, MODS_OUTDATED, NOT_CONNECTED, REFUSED, refusalNote, UPDATE_MODS_PROMPT } from "./vibest-model.ts"

describe("watch notes", () => {
  it("tells the person to update the mods when vibest refuses their protocol", () => {
    expect(refusalNote("ProtocolRejected")).toBe("The vibest mods need updating to match vibest")
  })

  it("says vibest refused the connection for any other refusal, never the daemon's own words", () => {
    expect(refusalNote("Unauthorized")).toBe("vibest refused the connection")
    expect(refusalNote("")).toBe("vibest refused the connection")
  })

  it("counts every failed connection as not watching, and waiting or live as watching", () => {
    expect([NOT_CONNECTED, MODS_OUTDATED, REFUSED].map(cannotWatch)).toEqual([true, true, true])
    expect(["", "Connecting…", "Reconnecting to vibest…"].map(cannotWatch)).toEqual([false, false, false])
  })

  it("offers the same update prompt the README and docs/features/update.md give", () => {
    const docs = import.meta.glob(["../../README.md", "../../../../docs/features/update.md"], {
      query: "?raw",
      import: "default",
      eager: true,
    })

    expect(Object.keys(docs)).toHaveLength(2)

    for (const text of Object.values(docs)) expect(text).toContain(UPDATE_MODS_PROMPT)
  })
})
