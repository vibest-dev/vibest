import { describe, expect, it } from "vitest"

import { environmentOf, LOCAL, MINI, mockState, sessionOf } from "../fakes/vibest-mock.ts"
import {
  cannotWatch,
  downEnvironments,
  environmentDown,
  hiddenTerminalNote,
  LAYOUT_TOO_OLD,
  NOT_CONNECTED,
  REFUSED,
  refusalNote,
  runningAgents,
  shownStatus,
  VIBEST_TOO_OLD,
  withAway,
} from "../src/vibest-model.ts"

describe("watch notes", () => {
  it("says which of the two is too old when vibest refuses the layout's protocol", () => {
    expect(refusalNote("ProtocolRejected", 76, 75)).toBe("This layout is too old")
    expect(refusalNote("ProtocolRejected", 74, 75)).toBe("Vibest is too old")
    expect(refusalNote("ProtocolRejected", 75, 75)).toBe("vibest refused the connection")
    expect(refusalNote("ProtocolRejected", 0, 75)).toBe("vibest refused the connection")
    expect(refusalNote("ProtocolRejected", 74, 75, 44)).toBe("vibest refused the connection")
  })

  it("says vibest refused the connection for any other refusal, never the daemon's own words", () => {
    expect(refusalNote("Unauthorized", 0, 75)).toBe("vibest refused the connection")
    expect(refusalNote("", 0, 75)).toBe("vibest refused the connection")
  })

  it("counts every failed connection as not watching, and waiting or live as watching", () => {
    const failed = [NOT_CONNECTED, LAYOUT_TOO_OLD, VIBEST_TOO_OLD, REFUSED]

    expect(failed.map(cannotWatch)).toEqual([true, true, true, true])
    expect(["", "Connecting…", "Reconnecting to vibest…"].map(cannotWatch)).toEqual([false, false, false])
  })
})

describe("runningAgents", () => {
  it("lists the running agents a session started, deepest first, on its own machine only", () => {
    const hc = { runtime: "hc" as const, target: { address: "t1" } }
    const root = sessionOf({ sessionId: "root", terminal: hc })
    const idle = sessionOf({ sessionId: "idle", parentSessionId: "root" })
    const grand = sessionOf({ sessionId: "grand", parentSessionId: "idle", terminal: hc })
    const child = sessionOf({ sessionId: "child", parentSessionId: "root", terminal: hc })
    const elsewhere = sessionOf({ sessionId: "away", parentSessionId: "root", environmentId: MINI, terminal: hc })

    expect(runningAgents([root, idle, grand, child, elsewhere], root.session).map((s) => s.session.sessionId)).toEqual([
      "grand",
      "child",
    ])
    expect(runningAgents([root], root.session)).toEqual([])
  })
})

describe("withAway", () => {
  it("takes the live state from an agent of a machine that is away, and gives it back", () => {
    const mini = environmentOf(MINI, "mini", "unreachable")
    const state = { ...mockState(0), environments: [mini] }
    const agent = sessionOf({ environmentId: MINI, status: "working" })
    const away = withAway(state, agent)

    expect(shownStatus(away)).toBe("unknown")
    expect(shownStatus(withAway({ ...state, environments: [] }, away))).toBe("working")
  })
})

describe("hiddenTerminalNote", () => {
  it("gives vibest's note on why the terminal's runtime is not visible here, the environment's reason when it is not connected, and none for a session without a terminal", () => {
    const note = "hc on mini is offline"
    const mini = { ...environmentOf(MINI, "mini", "connected"), here: [{ runtime: "hc", visible: false, note }] }
    const state = { ...mockState(0), localEnvironmentId: LOCAL, environments: [mini] }

    const running = sessionOf({
      environmentId: MINI,
      terminal: { runtime: "hc", environmentId: MINI, target: { address: "t2" } },
    })

    expect(hiddenTerminalNote(state, running.session)).toBe(note)
    expect(hiddenTerminalNote(state, sessionOf({ environmentId: MINI }).session)).toBeNull()

    const why = "mini runs an older vibest"
    const old = { ...state, environments: [{ ...mini, status: "needs_upgrade" as const, why }] }

    expect(hiddenTerminalNote(old, running.session)).toBe(why)
  })
})

describe("environmentDown", () => {
  it("says why a machine that is not connected is out of reach, and nothing for a connected or unknown one", () => {
    const state = {
      ...mockState(0),
      localEnvironmentId: LOCAL,
      environments: [environmentOf(MINI, "mini", "unreachable"), environmentOf(LOCAL, "here", "connected")],
    }

    expect(environmentDown(state, MINI)).toBe("mini is unreachable")
    expect(environmentDown(state, LOCAL)).toBeNull()
    expect(environmentDown(state, "gone")).toBeNull()
    expect([...downEnvironments(state)]).toEqual([MINI])
  })

  it("holds every computer out of reach while vibestd cannot be watched, not while it reconnects", () => {
    const state = {
      ...mockState(0),
      localEnvironmentId: LOCAL,
      environments: [environmentOf(MINI, "mini", "connected")],
      note: NOT_CONNECTED,
    }

    expect(environmentDown(state, LOCAL)).toBe(NOT_CONNECTED)
    expect([...downEnvironments(state)]).toEqual([LOCAL, MINI])
    expect([...downEnvironments({ ...state, note: "Reconnecting to vibest…" })]).toEqual([])
  })
})
