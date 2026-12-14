import { describe, expect, it } from "vitest"

import { environmentOf } from "../../shared/vibest-mock.ts"
import type { VibestEnvironment } from "../../shared/vibest-model.ts"
import { machineLinkRows, machineLinks, openAttempts, sshTarget, refusedAttempt } from "./machine-links.ts"

const added = (name: string, status: VibestEnvironment["status"], why = ""): VibestEnvironment => ({
  ...environmentOf(`id-${name}`, name, status, why),
  here: [{ runtime: "hc", visible: true, as: name }],
})

describe("machineLinks", () => {
  it("says a machine herdr knows and vibest does not is not added", () => {
    expect(machineLinks(["mac-mini"], [], [])).toEqual([{ name: "mac-mini", status: "not-added", why: "" }])
  })

  it("uses the machine reported by hc to match a known environment", () => {
    expect(machineLinks(["mac-mini"], [added("mac-mini", "unreachable", "ssh timed out")], [])).toEqual([
      { environmentId: "id-mac-mini", name: "mac-mini", status: "unreachable", why: "ssh timed out" },
    ])
  })

  it("keeps both owners with the same label and matches only explicit Herdr names", () => {
    const a = {
      ...added("box", "needs_login"),
      environmentId: "a",
      here: [{ runtime: "hc", visible: true, as: "alpha" }],
    }

    const b: VibestEnvironment = { ...a, environmentId: "b", here: [] }
    const links = machineLinks(["box", "alpha"], [a, b], [])
    expect(machineLinkRows(links, new Map()).map((r) => [r.name, r.canConnect, r.login])).toEqual([
      ["box", true, null],
      ["box", false, "vibest environment login a"],
      ["box", false, "vibest environment login b"],
    ])
  })

  it("counts a machine herdr reaches at an environment's ssh target as that environment while hc there is silent", () => {
    const silent: VibestEnvironment = { ...environmentOf("id-vps", "vps", "unreachable"), here: [] }
    const rows = [{ name: "vps-box", target: "vps" }]

    expect(machineLinks(["vps-box"], [silent], rows).map((l) => l.status)).toEqual(["unreachable"])
  })

  it("does not adopt a machine herdr reaches with its own command", () => {
    const rows = [{ name: "vps-box", target: "vps", via: true }]

    expect(machineLinks(["vps-box"], [environmentOf("id-vps", "vps", "connected")], rows)[0]?.status).toBe("not-added")
  })

  it("offers nothing to add until herdr has listed its targets", () => {
    expect(machineLinks(["mac-mini"], [], null)).toEqual([])
  })

  it("leaves this computer out", () => {
    expect(machineLinks([null], [], [])).toEqual([])
  })

  it("lists a machine only vibest knows after herdr's machines", () => {
    expect(machineLinks(["mac-mini"], [added("vps", "connecting")], [])).toEqual([
      { name: "mac-mini", status: "not-added", why: "" },
      { environmentId: "id-vps", name: "vps", status: "connecting", why: "" },
    ])
  })

  it("treats names that differ in case as two machines", () => {
    expect(machineLinks(["Mac-Mini"], [added("mac-mini", "connected")], [])).toEqual([
      { name: "Mac-Mini", status: "not-added", why: "" },
      { environmentId: "id-mac-mini", name: "mac-mini", status: "connected", why: "" },
    ])
  })
})

describe("machineLinkRows", () => {
  const none = new Map<string, never>()

  it("shows no row for a connected machine", () => {
    expect(
      machineLinkRows([{ environmentId: "id-mac-mini", name: "mac-mini", status: "connected", why: "" }], none),
    ).toEqual([])
  })

  it("offers Connect for a machine that is not added", () => {
    expect(machineLinkRows([{ name: "mac-mini", status: "not-added", why: "" }], none)).toEqual([
      {
        name: "mac-mini",
        badge: "",
        note: "Not connected to vibest",
        detail: null,
        why: "",
        canConnect: true,
        login: null,
      },
    ])
  })

  it("words each state vibest reports with a compact badge, full tooltip note, and no action", () => {
    const rows = machineLinkRows(
      [
        { environmentId: "id-a", name: "a", status: "connecting", why: "" },
        { environmentId: "id-b", name: "b", status: "unreachable", why: "" },
        { environmentId: "id-c", name: "c", status: "needs_upgrade", why: "" },
      ],
      none,
    )

    expect(rows.map((row) => row.badge)).toEqual(["Connecting…", "Offline", "Update vibest"])
    expect(rows.map((row) => row.note)).toEqual(["Connecting…", "Can't be reached", "Runs another vibest version"])
    expect(rows.every((row) => row.detail === null)).toBe(true)
    expect(rows.some((row) => row.canConnect)).toBe(false)
  })

  it("says Connecting and withholds the action while an add is in flight", () => {
    expect(
      machineLinkRows([{ name: "mac-mini", status: "not-added", why: "" }], new Map([["mac-mini", "connecting"]])),
    ).toEqual([
      {
        name: "mac-mini",
        badge: "Connecting…",
        note: "Connecting…",
        detail: null,
        why: "",
        canConnect: false,
        login: null,
      },
    ])
  })

  it("names the machine that could not be connected and keeps the action", () => {
    expect(
      machineLinkRows([{ name: "mac-mini", status: "not-added", why: "" }], new Map([["mac-mini", "failed"]])),
    ).toEqual([
      {
        name: "mac-mini",
        badge: "",
        note: "Couldn't connect mac-mini. Check that vibest is installed there and ssh needs no password",
        detail: "Couldn't connect mac-mini. Check that vibest is installed there and ssh needs no password",
        why: "",
        canConnect: true,
        login: null,
      },
    ])
  })

  it("lets the state vibest reports win over an earlier attempt", () => {
    expect(
      machineLinkRows(
        [{ environmentId: "id-mac-mini", name: "mac-mini", status: "unreachable", why: "" }],
        new Map([["mac-mini", "failed"]]),
      ),
    ).toEqual([
      {
        environmentId: "id-mac-mini",
        name: "mac-mini",
        badge: "Offline",
        note: "Can't be reached",
        detail: null,
        why: "",
        canConnect: false,
        login: null,
      },
    ])
  })

  it("offers the login command for a machine that needs a login", () => {
    expect(
      machineLinkRows(
        [{ environmentId: "id-mac-mini", name: "mac-mini", status: "needs_login", why: "ssh refused the key" }],
        none,
      ),
    ).toEqual([
      {
        name: "mac-mini",
        environmentId: "id-mac-mini",
        badge: "",
        note: "Needs a login",
        detail: null,
        why: "ssh refused the key",
        canConnect: false,
        login: "vibest environment login id-mac-mini",
      },
    ])
  })
})

describe("openAttempts", () => {
  it("keeps the attempt for a machine that is still not added", () => {
    const attempts = new Map([["mac-mini", "connecting"] as const])

    expect(openAttempts(attempts, [{ name: "mac-mini", status: "not-added", why: "" }])).toEqual(attempts)
  })

  it("forgets the attempt once vibest reports the machine", () => {
    const attempts = new Map([["mac-mini", "connecting"] as const])

    expect(
      openAttempts(attempts, [{ environmentId: "id-mac-mini", name: "mac-mini", status: "connected", why: "" }]).size,
    ).toBe(0)
  })
})

describe("sshTarget", () => {
  it("is the target herdr reaches the machine by", () => {
    expect(sshTarget([{ name: "vps", target: "me@10.0.0.7" }], "vps")).toBe("me@10.0.0.7")
  })

  it("is nothing for a machine herdr reaches with its own command", () => {
    expect(sshTarget([{ name: "box", target: "fly ssh console -C", via: true }], "box")).toBeNull()
  })

  it("is nothing for a machine herdr does not list", () => {
    expect(sshTarget([], "vps")).toBeNull()
  })

  it("says why a connect was refused when vibest names the reason, and what to check when it does not", () => {
    const note = (tag: string): string | undefined =>
      machineLinkRows(
        [{ name: "mac-mini", status: "not-added", why: "" }],
        new Map([["mac-mini", refusedAttempt(tag)]]),
      )[0]?.note

    expect(note("EnvironmentIncompatible")).toBe("Runs another vibest version")
    expect(note("EnvironmentAlreadyAdded")).toBe("Is connected under another name")
    expect(note("EnvironmentFailed")).toBe(
      "Couldn't connect mac-mini. Check that vibest is installed there and ssh needs no password",
    )
    expect(note("")).toBe("Couldn't connect mac-mini. Check that vibest is installed there and ssh needs no password")
  })
})
