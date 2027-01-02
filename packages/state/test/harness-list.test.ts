import type { HarnessInfo } from "@vibest/schema/session"
import { describe, expect, it } from "vitest"

import { environmentOf, LOCAL, MINI, DEVBOX } from "../fakes/vibest-mock.ts"
import {
  harnessChanged,
  harnessesConnected,
  harnessFixLabel,
  harnessProblem,
  harnessView,
} from "../src/harness-list.ts"
import { LAYOUT_TOO_OLD, NOT_CONNECTED, REFUSED, type WatchedState } from "../src/vibest-model.ts"
import { emptyState } from "../src/watch-state.ts"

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
  localEnvironmentId: LOCAL,
  environments: [environmentOf(MINI, "mini", "connected"), environmentOf(DEVBOX, "devbox", "unreachable")],
}

const view = (state: WatchedState, machine: string) => harnessView(state, state.harnesses, machine)

describe("harness lists", () => {
  it("keeps only each harness's id and whether it can start, never the daemon's message", () => {
    const listed = harnessesConnected(connected, LOCAL, [info("claude", AVAILABLE), info("pi", MISSING)])

    expect(view(listed, LOCAL)).toEqual({
      harnesses: [
        { id: "claude", availability: "available" },
        { id: "pi", availability: "missing" },
      ],
      loading: false,
      failed: false,
    })
  })

  it("keeps that a harness can change an earlier message", () => {
    const listed = harnessesConnected(connected, LOCAL, [{ ...info("claude", AVAILABLE), editMessages: true }])

    expect(view(listed, LOCAL).harnesses).toEqual([{ id: "claude", availability: "available", editMessages: true }])
  })

  it("applies a change to a listed harness in place and appends a new one", () => {
    const listed = harnessesConnected(connected, LOCAL, [info("pi", MISSING), info("claude", AVAILABLE)])
    const installed = harnessChanged(listed, LOCAL, info("pi", AVAILABLE))
    const added = harnessChanged(installed, LOCAL, info("grok", MISSING))

    expect(view(added, LOCAL).harnesses).toEqual([
      { id: "pi", availability: "available" },
      { id: "claude", availability: "available" },
      { id: "grok", availability: "missing" },
    ])
  })

  it("changes only the list of the machine the event names, and none before its server.connected", () => {
    const both = harnessesConnected(harnessesConnected(connected, LOCAL, [info("pi", MISSING)]), MINI, [
      info("pi", MISSING),
    ])

    const changed = harnessChanged(both, MINI, info("pi", AVAILABLE))

    expect(view(changed, LOCAL).harnesses).toEqual([{ id: "pi", availability: "missing" }])
    expect(view(changed, MINI).harnesses).toEqual([{ id: "pi", availability: "available" }])
    expect(harnessChanged(connected, LOCAL, info("pi", AVAILABLE)).harnesses).toEqual([])
  })

  it("shows loading until a machine's list arrives, and a failure when vibest or the machine cannot be reached", () => {
    expect(view(connected, LOCAL)).toEqual({ harnesses: [], loading: true, failed: false })
    expect(view(connected, MINI).loading).toBe(true)
    expect(view({ ...connected, note: NOT_CONNECTED }, LOCAL).failed).toBe(true)
    expect(view({ ...connected, note: LAYOUT_TOO_OLD }, LOCAL).failed).toBe(true)
    expect(view({ ...connected, note: REFUSED }, LOCAL).failed).toBe(true)
    expect(view(connected, DEVBOX).failed).toBe(true)
    expect(view(connected, "unknown").failed).toBe(true)
  })

  it("keeps the command that fixes an outdated harness or one that needs setup", () => {
    const update = ["vibest", "harness", "upgrade", "claude"]
    const setup = ["vibest", "harness", "setup", "agy"]

    const listed = harnessesConnected(connected, LOCAL, [
      info("claude", { type: "outdated", message: "too old", update }),
      info("agy", { type: "setup", message: "not set up", setup }),
    ])

    const [claude, agy] = view(listed, LOCAL).harnesses
    expect(claude).toEqual({ id: "claude", availability: "outdated", fix: update })
    expect(agy).toEqual({ id: "agy", availability: "setup", fix: setup })
    expect([harnessFixLabel(claude!), harnessFixLabel(agy!)]).toEqual(["Update", "Set up"])
    expect(harnessFixLabel({ id: "pi", availability: "missing" })).toBeUndefined()
  })

  it("says in fixed words why a harness cannot start, and nothing for one that can", () => {
    expect(harnessProblem("available")).toBe("")
    expect(harnessProblem("missing")).toBe("Not installed")
    expect(harnessProblem("outdated")).toBe("Needs an update")
    expect(harnessProblem("setup")).toBe("Needs setup")
    expect(harnessProblem("plugin")).toBe("Plugin isn't working")
  })
})
