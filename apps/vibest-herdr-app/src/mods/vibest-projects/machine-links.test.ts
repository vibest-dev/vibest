import { describe, expect, it } from "vitest"

import type { VibestMachine } from "../../shared/vibest-model.ts"
import { machineLinkRows, machineLinks, openAttempts, sshTarget, refusedAttempt } from "./machine-links.ts"

const added = (name: string, state: VibestMachine["state"]): VibestMachine => ({ name, state, reason: "" })

describe("machineLinks", () => {
  it("says a machine herdr knows and vibest does not is not added", () => {
    expect(machineLinks(["mac-mini"], [])).toEqual([{ name: "mac-mini", status: "not-added" }])
  })

  it("gives a machine of the same name the state vibest reports", () => {
    expect(machineLinks(["mac-mini"], [added("mac-mini", "unreachable")])).toEqual([
      { name: "mac-mini", status: "unreachable" },
    ])
  })

  it("leaves this computer out", () => {
    expect(machineLinks([null], [])).toEqual([])
  })

  it("lists a machine only vibest knows after herdr's machines", () => {
    expect(machineLinks(["mac-mini"], [added("vps", "connecting")])).toEqual([
      { name: "mac-mini", status: "not-added" },
      { name: "vps", status: "connecting" },
    ])
  })

  it("treats names that differ in case as two machines", () => {
    expect(machineLinks(["Mac-Mini"], [added("mac-mini", "connected")])).toEqual([
      { name: "Mac-Mini", status: "not-added" },
      { name: "mac-mini", status: "connected" },
    ])
  })
})

describe("machineLinkRows", () => {
  const none = new Map<string, never>()

  it("shows no row for a connected machine", () => {
    expect(machineLinkRows([{ name: "mac-mini", status: "connected" }], none)).toEqual([])
  })

  it("offers Connect for a machine that is not added", () => {
    expect(machineLinkRows([{ name: "mac-mini", status: "not-added" }], none)).toEqual([
      { name: "mac-mini", note: "Not connected to vibest", canConnect: true },
    ])
  })

  it("words each state vibest reports with a fixed sentence and no action", () => {
    const rows = machineLinkRows(
      [
        { name: "a", status: "connecting" },
        { name: "b", status: "unreachable" },
        { name: "c", status: "incompatible" },
        { name: "d", status: "different" },
      ],
      none,
    )

    expect(rows.map((row) => row.note)).toEqual([
      "Connecting…",
      "Can't be reached",
      "Runs another vibest version",
      "Is a different vibest now",
    ])
    expect(rows.some((row) => row.canConnect)).toBe(false)
  })

  it("says Connecting and withholds the action while an add is in flight", () => {
    expect(machineLinkRows([{ name: "mac-mini", status: "not-added" }], new Map([["mac-mini", "connecting"]]))).toEqual(
      [{ name: "mac-mini", note: "Connecting…", canConnect: false }],
    )
  })

  it("names the machine that could not be connected and keeps the action", () => {
    expect(machineLinkRows([{ name: "mac-mini", status: "not-added" }], new Map([["mac-mini", "failed"]]))).toEqual([
      {
        name: "mac-mini",
        note: "Couldn't connect mac-mini. Check that vibest is installed there and ssh needs no password",
        canConnect: true,
      },
    ])
  })

  it("lets the state vibest reports win over an earlier attempt", () => {
    expect(machineLinkRows([{ name: "mac-mini", status: "unreachable" }], new Map([["mac-mini", "failed"]]))).toEqual([
      { name: "mac-mini", note: "Can't be reached", canConnect: false },
    ])
  })
})

describe("openAttempts", () => {
  it("keeps the attempt for a machine that is still not added", () => {
    const attempts = new Map([["mac-mini", "connecting"] as const])

    expect(openAttempts(attempts, [{ name: "mac-mini", status: "not-added" }])).toEqual(attempts)
  })

  it("forgets the attempt once vibest reports the machine", () => {
    const attempts = new Map([["mac-mini", "connecting"] as const])

    expect(openAttempts(attempts, [{ name: "mac-mini", status: "connected" }]).size).toBe(0)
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
      machineLinkRows([{ name: "mac-mini", status: "not-added" }], new Map([["mac-mini", refusedAttempt(tag)]]))[0]
        ?.note

    expect(note("MachineIncompatible")).toBe("Runs another vibest version")
    expect(note("AlreadyAdded")).toBe("Is connected under another name")
    expect(note("MachineFailed")).toBe(
      "Couldn't connect mac-mini. Check that vibest is installed there and ssh needs no password",
    )
    expect(note("")).toBe("Couldn't connect mac-mini. Check that vibest is installed there and ssh needs no password")
  })
})
