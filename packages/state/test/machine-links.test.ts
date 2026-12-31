import { describe, expect, it } from "vitest"

import { environmentOf } from "../fakes/vibest-mock.ts"
import { connectionLine, machineLinkRows, upgradeSpace } from "../src/machine-links.ts"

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
        login: "vibest environment login mac-mini",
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
        "a runs a vibest too old to answer server.ping; run vibest environment upgrade a",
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
      { argv: ["vibest", "environment", "upgrade", "a"], target: "a" },
      { argv: ["vibest", "upgrade"], target: "this computer" },
      null,
    ])
  })

  it("opens the upgrade on this computer even while a remote space is shown", () => {
    const space = (id: string, machine: string | null, active: boolean) => ({ id, machine, active })

    expect(upgradeSpace([space("s1", null, false), space("box/s2", "box", true)])).toBe("s1")
    expect(upgradeSpace([space("s1", null, false), space("s3", null, true)])).toBe("s3")
    expect(upgradeSpace([space("box/s2", "box", true)])).toBeNull()
  })

  it("opens the upgrade in a plain local space rather than the active project space", () => {
    const space = (id: string, machine: string | null, active: boolean) => ({ id, machine, active })

    expect(upgradeSpace([space("s1", null, false), space("vibest-prj_01af", null, true)])).toBe("s1")
    expect(upgradeSpace([space("vibest-prj_01af", null, true), space("vibest-projects", null, false)])).toBeNull()
  })

  it("keeps two environments with the same name apart", () => {
    const rows = machineLinkRows([environmentOf("a", "box", "connecting"), environmentOf("b", "box", "connecting")])

    expect(rows.map((row) => row.environmentId)).toEqual(["a", "b"])
  })
})

describe("connectionLine", () => {
  const said = (...statuses: readonly [string, Parameters<typeof environmentOf>[2]][]) => {
    const line = connectionLine(statuses.map(([name, status]) => environmentOf(`id-${name}`, name, status)))

    return line && `${line.before}${line.name}${line.after}`
  }

  it("says what needs the person before what is connecting, in one line", () => {
    expect(said(["M1", "connected"], ["box", "unreachable"])).toBeNull()
    expect(said(["M1", "connecting"])).toBe("Connecting to M1…")
    expect(said(["M1", "connecting"], ["box", "connecting"])).toBe("Connecting to 2 environments…")
    expect(said(["box", "connecting"], ["M1", "needs_login"])).toBe("M1 needs a login")
    expect(said(["M1", "needs_upgrade"])).toBe("M1 runs another version")
    expect(said(["M1", "needs_upgrade"], ["box", "needs_login"])).toBe("2 environments need you")
  })
})
