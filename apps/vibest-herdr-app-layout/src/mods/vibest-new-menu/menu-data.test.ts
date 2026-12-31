import type { Program } from "herdr"
import { describe, expect, it } from "vitest"

import { harnessVisual } from "../../shared/harness-visual.ts"
import { markPath } from "../../shared/icons.ts"
import { type KnownAgent, menuHarnessRows, menuHeight, spaceAgentRows, spaceMenuHeight } from "./menu-data.ts"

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
  it("resolves harness visuals from the icon index first, then knownAgents, then fallback", () => {
    expect(harnessVisual("grok", [])).toEqual({
      icon: markPath("grok"),
      tint: true,
      label: "Grok Build",
    })
    expect(harnessVisual("claude", [{ ...known[0]!, icon: "icons/custom-claude.svg" }])).toEqual({
      icon: markPath("claude"),
      tint: true,
      label: "Claude Code",
    })
    expect(harnessVisual("agy", known)).toEqual({
      icon: markPath("antigravity"),
      tint: true,
      label: "Antigravity",
    })
    expect(harnessVisual("kiro", known)).toEqual({
      icon: markPath("kiro"),
      tint: true,
      label: "Kiro",
    })
    expect(
      harnessVisual("custom-tool", [
        { ...known[0]!, key: "custom-tool", name: "Custom Tool", icon: "icons/custom-tool.svg" },
      ]),
    ).toEqual({
      icon: "icons/custom-tool.svg",
      tint: false,
      label: "Custom Tool",
    })
    expect(harnessVisual("custom-bot", known)).toEqual({
      icon: markPath("agent"),
      tint: true,
      label: "custom-bot",
    })
  })

  it("assigns 1..9 shortcuts only to usable harnesses and says why each of the others cannot start", () => {
    const rows = menuHarnessRows(
      [
        { id: "claude", availability: "available" },
        { id: "codex", availability: "missing" },
        { id: "pi", availability: "available" },
        { id: "grok", availability: "outdated" },
      ],
      known,
    )

    expect(rows.map((r) => ({ harness: r.harness, enabled: r.enabled, hint: r.hint }))).toEqual([
      { harness: "claude", enabled: true, hint: "1" },
      { harness: "codex", enabled: false, hint: "Not installed" },
      { harness: "pi", enabled: true, hint: "2" },
      { harness: "grok", enabled: false, hint: "Needs an update" },
    ])
  })

  it("distinguishes equal program labels without changing the visible menu", () => {
    const rows = menuHarnessRows(
      [
        { id: "antigravity", availability: "available" },
        { id: "agy", availability: "missing" },
      ],
      [],
    )

    expect(rows.map((row) => [row.label, row.controlName])).toEqual([
      ["Antigravity", "Antigravity (1)"],
      ["Antigravity", "Antigravity (2)"],
    ])
  })

  it("calculates exact height for all harnesses without scrolling and caps cleanly within 540px", () => {
    const full = { showTerminal: true, showHeading: true, showTask: true }

    expect(menuHeight(3, { hasMachinePicker: false, ...full })).toBe(185)
    expect(menuHeight(6, { hasMachinePicker: true, ...full })).toBe(312)
    expect(menuHeight(20, { hasMachinePicker: true, ...full })).toBe(540)
    expect(menuHeight(3, { hasMachinePicker: false, showTerminal: false, showHeading: false, showTask: false })).toBe(
      96,
    )
    expect(menuHeight(3, { hasMachinePicker: true, showTerminal: false, showHeading: true, showTask: false })).toBe(163)
    expect(spaceMenuHeight(3, true)).toBe(241)
    expect(spaceMenuHeight(3, false)).toBe(185)
    expect(spaceMenuHeight(20, true)).toBe(540)
  })

  it("builds space agent rows with installed shortcuts and up to two uninstalled entries", () => {
    const agents: KnownAgent[] = [
      { ...known[0]!, run: ["claude"], installed: true },
      { ...known[0]!, key: "codex", name: "Codex", icon: null, run: ["codex"], installed: false },
      { ...known[0]!, key: "pi", name: "Pi", icon: "icons/pi.svg", run: ["pi"], installed: false },
      { ...known[0]!, key: "agy", name: "Antigravity", run: ["agy"], installed: false },
    ]

    expect(
      spaceAgentRows(agents, false).map((r) => ({ key: r.key, enabled: r.enabled, hint: r.hint, icon: r.icon })),
    ).toEqual([
      { key: "claude", enabled: true, hint: "1", icon: markPath("claude") },
      { key: "codex", enabled: false, hint: "not installed", icon: markPath("codex") },
      { key: "pi", enabled: false, hint: "not installed", icon: markPath("pi") },
    ])
    expect(spaceAgentRows(agents, true).map((r) => r.key)).toEqual(["claude"])
  })
})
