import type { HarnessInfo } from "@vibest/schema/session"
import { describe, expect, it } from "vitest"

import {
  harnessChanged,
  harnessesListed,
  harnessListFailed,
  harnessListRetried,
  harnessProblem,
  harnessView,
  listingHarnesses,
  unlistedMachines,
} from "./harness-list.ts"
import { LOCAL, MODS_OUTDATED, NOT_CONNECTED, REFUSED, type WatchedState } from "./vibest-model.ts"
import { emptyState } from "./watch-state.ts"

const info = (id: string, status: HarnessInfo["status"]): HarnessInfo => ({
  harnessId: id,
  binary: id,
  status,
  listing: { type: "pending" },
})

const AVAILABLE: HarnessInfo["status"] = { type: "available" }
const MISSING: HarnessInfo["status"] = { type: "missing", message: "pi is not on PATH" }

const connected: WatchedState = {
  ...emptyState(""),
  machines: [
    { name: "mini", state: "connected", why: "", kind: null },
    { name: "devbox", state: "unreachable", why: "", kind: null },
  ],
}

const view = (state: WatchedState, machine: string) => harnessView(state, state.harnesses, machine)

describe("harness lists", () => {
  it("asks for this machine and every connected machine once the snapshot has arrived", () => {
    expect(unlistedMachines(connected)).toEqual([LOCAL, "mini"])
    expect(unlistedMachines({ ...connected, note: "Connecting…" })).toEqual([])
  })

  it("does not ask again for a machine that is being listed, is listed, or has just failed", () => {
    const asked = listingHarnesses(connected, LOCAL)

    expect(unlistedMachines(asked)).toEqual(["mini"])
    expect(unlistedMachines(harnessesListed(asked, LOCAL, []))).toEqual(["mini"])
    expect(unlistedMachines(harnessListFailed(asked, LOCAL))).toEqual(["mini"])
  })

  it("asks again for a machine whose list failed once its retry is due", () => {
    const failed = harnessListFailed(listingHarnesses(connected, LOCAL), LOCAL)

    expect(unlistedMachines(harnessListRetried(failed, LOCAL))).toEqual([LOCAL, "mini"])
  })

  it("leaves a list alone when a retry comes due after it was asked for again or arrived", () => {
    const asked = listingHarnesses(connected, LOCAL)
    const listed = harnessesListed(asked, LOCAL, [info("pi", AVAILABLE)])

    expect(harnessListRetried(asked, LOCAL)).toBe(asked)
    expect(harnessListRetried(listed, LOCAL)).toBe(listed)
    expect(harnessListRetried(connected, LOCAL)).toBe(connected)
  })

  it("keeps only each harness's id and whether it can start, never the daemon's message", () => {
    const listed = harnessesListed(connected, LOCAL, [info("claude", AVAILABLE), info("pi", MISSING)])

    expect(view(listed, LOCAL)).toEqual({
      harnesses: [
        { id: "claude", availability: "available" },
        { id: "pi", availability: "missing" },
      ],
      loading: false,
      failed: false,
    })
  })

  it("applies a change to a listed harness in place and appends a new one", () => {
    const listed = harnessesListed(connected, LOCAL, [info("pi", MISSING), info("claude", AVAILABLE)])
    const installed = harnessChanged(listed, LOCAL, info("pi", AVAILABLE))
    const added = harnessChanged(installed, LOCAL, info("grok", MISSING))

    expect(view(added, LOCAL).harnesses).toEqual([
      { id: "pi", availability: "available" },
      { id: "claude", availability: "available" },
      { id: "grok", availability: "missing" },
    ])
  })

  it("changes only the list of the machine the event names", () => {
    const both = harnessesListed(harnessesListed(connected, LOCAL, [info("pi", MISSING)]), "mini", [
      info("pi", MISSING),
    ])

    const changed = harnessChanged(both, "mini", info("pi", AVAILABLE))

    expect(view(changed, LOCAL).harnesses).toEqual([{ id: "pi", availability: "missing" }])
    expect(view(changed, "mini").harnesses).toEqual([{ id: "pi", availability: "available" }])
  })

  it("lets a change that arrived while the list was being read win over the list", () => {
    const asked = harnessChanged(listingHarnesses(connected, LOCAL), LOCAL, info("pi", AVAILABLE))
    const listed = harnessesListed(asked, LOCAL, [info("claude", AVAILABLE), info("pi", MISSING)])

    expect(view(listed, LOCAL).harnesses).toEqual([
      { id: "claude", availability: "available" },
      { id: "pi", availability: "available" },
    ])
  })

  it("ignores a change for a machine whose list was never asked for or failed", () => {
    expect(harnessChanged(connected, LOCAL, info("pi", AVAILABLE))).toBe(connected)

    const failed = harnessListFailed(listingHarnesses(connected, LOCAL), LOCAL)

    expect(harnessChanged(failed, LOCAL, info("pi", AVAILABLE))).toBe(failed)
  })

  it("keeps a list that already arrived when an older read of it fails", () => {
    const listed = harnessesListed(listingHarnesses(connected, LOCAL), LOCAL, [info("pi", AVAILABLE)])

    expect(harnessListFailed(listed, LOCAL)).toBe(listed)
  })

  it("shows loading until the list arrives, and a failure when it could not be read", () => {
    const asked = listingHarnesses(connected, LOCAL)

    expect(view(connected, LOCAL)).toEqual({ harnesses: [], loading: true, failed: false })
    expect(view(asked, LOCAL)).toEqual({ harnesses: [], loading: true, failed: false })
    expect(view(harnessListFailed(asked, LOCAL), LOCAL)).toEqual({ harnesses: [], loading: false, failed: true })
  })

  it("shows a failure instead of loading forever when vibest or the machine cannot be reached", () => {
    expect(view({ ...connected, note: NOT_CONNECTED }, LOCAL).failed).toBe(true)
    expect(view({ ...connected, note: MODS_OUTDATED }, LOCAL).failed).toBe(true)
    expect(view({ ...connected, note: REFUSED }, LOCAL).failed).toBe(true)
    expect(view(connected, "devbox").failed).toBe(true)
    expect(view(connected, "unknown").failed).toBe(true)
    expect(view(connected, "mini").loading).toBe(true)
  })

  it("says in fixed words why a harness cannot start, and nothing for one that can", () => {
    expect(harnessProblem("available")).toBe("")
    expect(harnessProblem("missing")).toBe("Not installed")
    expect(harnessProblem("outdated")).toBe("Needs an update")
    expect(harnessProblem("setup")).toBe("Needs setup")
    expect(harnessProblem("plugin")).toBe("Plugin isn't working")
  })
})
