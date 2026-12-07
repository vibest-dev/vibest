import { describe, expect, it } from "vitest"

import { LEASE_MS, leaseStep, parseLease } from "./watch-lease.ts"

describe("watch lease", () => {
  const now = 1_000_000

  it("is taken when nobody holds it or the holder went quiet, and kept by its holder", () => {
    expect(leaseStep(null, "a", false, now)).toBe("take")
    expect(leaseStep({ owner: "b", at: now - 3 * LEASE_MS }, "a", false, now)).toBe("take")
    expect(leaseStep({ owner: "a", at: now - LEASE_MS }, "a", true, now)).toBe("keep")
    expect(leaseStep({ owner: "a", at: now - 3 * LEASE_MS }, "a", true, now)).toBe("keep")
  })

  it("makes the others wait while a holder is alive, and one that also took it give it up", () => {
    expect(leaseStep({ owner: "b", at: now - LEASE_MS }, "a", false, now)).toBe("wait")
    expect(leaseStep({ owner: "b", at: now - LEASE_MS }, "a", true, now)).toBe("yield")
  })

  it("reads a stored lease, and nothing from an empty or partial one", () => {
    expect(parseLease(JSON.stringify({ owner: "a", at: 5 }))).toEqual({ owner: "a", at: 5 })
    expect(parseLease("")).toBeNull()
    expect(parseLease(JSON.stringify({ owner: "a" }))).toBeNull()
  })
})
