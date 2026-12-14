import { describe, expect, it } from "vitest"

import { environmentOf } from "../../shared/vibest-mock.ts"
import { machineLinkRows } from "./machine-links.ts"

describe("machineLinkRows", () => {
  it("shows no row for a connected environment", () => {
    expect(machineLinkRows([environmentOf("id-a", "a", "connected")])).toEqual([])
  })

  it("words each state vibest reports with a compact badge and a full tooltip note", () => {
    const rows = machineLinkRows([
      environmentOf("id-a", "a", "connecting"),
      environmentOf("id-b", "b", "unreachable"),
      environmentOf("id-c", "c", "needs_upgrade"),
    ])

    expect(rows.map((row) => row.badge)).toEqual(["Connecting…", "Offline", "Update vibest"])
    expect(rows.map((row) => row.note)).toEqual(["Connecting…", "Can't be reached", "Runs another vibest version"])
    expect(rows.every((row) => row.login === null)).toBe(true)
  })

  it("offers the login command for an environment that needs a login", () => {
    expect(machineLinkRows([environmentOf("id-mac-mini", "mac-mini", "needs_login", "ssh refused the key")])).toEqual([
      {
        environmentId: "id-mac-mini",
        name: "mac-mini",
        badge: "",
        note: "Needs a login",
        why: "ssh refused the key",
        login: "vibest environment login id-mac-mini",
      },
    ])
  })

  it("keeps two environments with the same name apart", () => {
    const rows = machineLinkRows([environmentOf("a", "box", "unreachable"), environmentOf("b", "box", "unreachable")])

    expect(rows.map((row) => row.environmentId)).toEqual(["a", "b"])
  })
})
