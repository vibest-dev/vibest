import { environmentOf } from "@vibest/state/fakes/vibest-mock"
import { describe, expect, it } from "vitest"

import { machineLinkRows } from "./machine-links.ts"

describe("machineLinkRows", () => {
  it("shows no row for a connected or an offline environment", () => {
    expect(
      machineLinkRows([environmentOf("id-a", "a", "connected"), environmentOf("id-b", "b", "unreachable")]),
    ).toEqual([])
  })

  it("words each other state vibest reports with a fixed sentence", () => {
    const rows = machineLinkRows([
      environmentOf("id-a", "a", "connecting"),
      environmentOf("id-c", "c", "needs_upgrade"),
    ])

    expect(rows.map((row) => row.note)).toEqual(["Connecting…", "Runs another vibest version"])
    expect(rows.every((row) => row.login === null)).toBe(true)
  })

  it("offers the login command for an environment that needs a login", () => {
    expect(machineLinkRows([environmentOf("id-mac-mini", "mac-mini", "needs_login", "ssh refused the key")])).toEqual([
      {
        environmentId: "id-mac-mini",
        name: "mac-mini",
        note: "Needs a login",
        why: "ssh refused the key",
        login: "vibest environment login id-mac-mini",
        upgrade: null,
      },
    ])
  })

  it("offers the upgrade command the reason names for an environment on another version", () => {
    const rows = machineLinkRows([
      environmentOf(
        "id-a",
        "a",
        "needs_upgrade",
        "a runs a vibest too old to answer server.ping; run vibest environment upgrade id-a",
      ),
      environmentOf(
        "id-b",
        "b",
        "needs_upgrade",
        "b runs vibest 0.0.9 (generation 40, this environment 39); update this environment (vibest upgrade)",
      ),
      environmentOf("id-c", "c", "needs_upgrade", "install one release on both environments"),
    ])

    expect(rows.map((row) => row.upgrade)).toEqual([
      ["vibest", "environment", "upgrade", "id-a"],
      ["vibest", "upgrade"],
      null,
    ])
  })

  it("keeps two environments with the same name apart", () => {
    const rows = machineLinkRows([environmentOf("a", "box", "connecting"), environmentOf("b", "box", "connecting")])

    expect(rows.map((row) => row.environmentId)).toEqual(["a", "b"])
  })
})
