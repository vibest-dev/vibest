import type { Program } from "herdr"
import { describe, expect, it } from "vitest"

import { harnessVisual } from "../../shared/harness-visual.ts"
import { menuHarnessRows, menuHeight } from "./menu-data.ts"

const known: Program[] = [
  {
    key: "claude",
    name: "Claude Code",
    icon: "icons/claude.svg",
    tint: false,
    tile: null,
    color: null,
    shell: false,
    agent: true,
  },
]

describe("menu-data", () => {
  it("resolves harness visuals from knownAgents first, then static presets, then fallback", () => {
    expect(harnessVisual("claude", known)).toEqual({
      icon: "icons/claude.svg",
      tint: false,
      label: "Claude Code",
    })
    expect(harnessVisual("agy", known)).toEqual({
      icon: "icons/antigravity.svg",
      tint: false,
      label: "Antigravity",
    })
    expect(harnessVisual("custom-bot", known)).toEqual({
      icon: "icons/agent.svg",
      tint: true,
      label: "custom-bot",
    })
  })

  it("assigns 1..9 shortcuts only to usable harnesses and shows problem text on unavailable ones", () => {
    const rows = menuHarnessRows(
      [
        { harness: "claude", problem: null },
        { harness: "codex", problem: "not installed" },
        { harness: "pi", problem: null },
      ],
      known,
    )

    expect(rows.map((r) => ({ harness: r.harness, enabled: r.enabled, hint: r.hint }))).toEqual([
      { harness: "claude", enabled: true, hint: "1" },
      { harness: "codex", enabled: false, hint: "not installed" },
      { harness: "pi", enabled: true, hint: "2" },
    ])
  })

  it("calculates exact height for all harnesses without scrolling and caps cleanly within 540px", () => {
    expect(menuHeight(3, false)).toBe(166)
    expect(menuHeight(6, true)).toBe(304)
    expect(menuHeight(20, true)).toBe(540)
  })
})
