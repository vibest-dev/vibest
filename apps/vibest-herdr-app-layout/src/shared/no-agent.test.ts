import { LOCAL, MINI } from "@vibest/state/fakes/vibest-mock"
import type { HarnessList, VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { missingHere, NO_AGENT_INSTALL_LINKS, noAgentTitleFor } from "./no-agent.ts"

const state: VibestState = {
  note: "",
  localEnvironmentId: LOCAL,
  localKind: null,
  environments: [],
  projects: [],
  sessions: [],
}

describe("no coding agent notice", () => {
  it("reports missingHere only for this computer when all harnesses have loaded as missing", () => {
    const allMissing: HarnessList[] = [
      {
        environmentId: LOCAL,
        harnesses: [
          { id: "claude", availability: "missing" },
          { id: "pi", availability: "missing" },
        ],
      },
      {
        environmentId: MINI,
        harnesses: [{ id: "claude", availability: "missing" }],
      },
    ]

    expect(missingHere(state, allMissing, LOCAL)).toBe(true)
    expect(missingHere(state, allMissing, MINI)).toBe(false)
    expect(missingHere(state, [], LOCAL)).toBe(false)

    const oneInstalled: HarnessList[] = [
      {
        environmentId: LOCAL,
        harnesses: [
          { id: "claude", availability: "missing" },
          { id: "pi", availability: "available" },
        ],
      },
    ]

    expect(missingHere(state, oneInstalled, LOCAL)).toBe(false)
  })

  it("names this Mac on macOS and includes all five coding agent install links", () => {
    expect(noAgentTitleFor(true)).toBe("No coding agent found on this Mac")
    expect(noAgentTitleFor(false)).toBe("No coding agent found on this computer")
    expect(NO_AGENT_INSTALL_LINKS).toContain("Claude Code")
    expect(NO_AGENT_INSTALL_LINKS).toContain("Pi")
    expect(NO_AGENT_INSTALL_LINKS).toContain("Grok Build")
    expect(NO_AGENT_INSTALL_LINKS).toContain("Antigravity")
    expect(NO_AGENT_INSTALL_LINKS).toContain("OpenCode")
  })
})
