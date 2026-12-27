import { environmentOf, MINI } from "@vibest/state/fakes/vibest-mock"
import { describe, expect, it } from "vitest"

import { awayLine } from "./away-line.ts"

describe("awayLine", () => {
  it("says a computer is disconnected without the technical reason", () => {
    const away = environmentOf(MINI, "studio", "unreachable", "peer did not answer HTTP pipe handshake in time")

    expect(awayLine([away], MINI)).toBe("studio is disconnected.")
    expect(awayLine([environmentOf(MINI, "studio", "connected")], MINI)).toBeNull()
  })

  it("keeps the command that logs in", () => {
    const login = environmentOf(MINI, "vps", "needs_login")

    expect(awayLine([login], MINI)).toBe("vps needs a login: run vibest environment login vps")
  })
})
