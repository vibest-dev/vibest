import type { PanelFile } from "@vibest/state/panel-file"
import { openItem, projectPanel } from "@vibest/state/panel-state"
import { describe, expect, it } from "vitest"

import { CACHE, SIGNAL, type Slot, switchChoice, VIEW } from "./view-state-slots.ts"

const roundTrip = <T>(slot: Slot<T>, value: T): T => slot.parse(slot.serialize(value))

describe("view state slots", () => {
  it("declares every key once", () => {
    const keys = [...Object.values(VIEW).map((slot) => slot.key), ...Object.values(CACHE), ...Object.values(SIGNAL)]

    expect(new Set(keys).size).toBe(keys.length)
  })

  it("falls back to each setting's default when nothing is stored", () => {
    expect(VIEW.projectTabs.parse(null)).toEqual({ byProject: {} })
    expect(VIEW.panels.parse(null)).toEqual({})
    expect(VIEW.projectMarks.parse("")).toEqual({})
    expect(VIEW.machineKinds.parse("")).toEqual({})
    expect(VIEW.machineIcons.parse(null)).toEqual({})
    expect(VIEW.hubCounts.parse(null)).toEqual({ attention: 0, automation: 0, projects: {} })
    expect(VIEW.foldedMachines.parse(null)).toEqual([])
    expect(VIEW.foldedProjects.parse(null)).toEqual([])
    expect(VIEW.recentProjects.parse(null)).toEqual([])
    expect(VIEW.recentProjects.parse("local:ses_1")).toEqual([])
  })

  it("reads the values the mods stored before", () => {
    expect(VIEW.hubCounts.parse(`{"attention":2,"automation":1}`)).toEqual({
      attention: 2,
      automation: 1,
      projects: {},
    })
    expect(VIEW.machineIcons.parse(`{"local":"laptop"}`)).toEqual({ local: "laptop" })
    expect(VIEW.foldedMachines.parse(`["mac-mini"]`)).toEqual(["mac-mini"])
    expect(VIEW.foldedMachines.parse("not json")).toEqual([])
    expect(VIEW.recentProjects.parse(["a", "b"])).toEqual(["a", "b"])
  })

  it("stores each setting so that it reads back the same", () => {
    const file: PanelFile = { path: "/r/a.md", on: null }

    const a = {
      ...openItem(projectPanel({}, "a"), file),
      issuesView: "list",
      flipped: ["done", "library:memory"],
      filesTreeOpen: false,
      mdSource: true,
    } as const

    const b = openItem(projectPanel({}, "b"), "library")
    const panels = roundTrip(VIEW.panels, { a, b })
    expect(projectPanel(panels, "a")).toEqual(a)
    expect(projectPanel(panels, "b")).toEqual(b)
    expect(projectPanel(panels, "c")).toEqual({
      badges: { agents: 0, issues: 0 },
      open: ["overview", "agents", "issues"],
      active: "overview",
      files: [],
      preview: null,
      issuesView: "board",
      flipped: [],
      filesTreeOpen: true,
      mdSource: false,
    })
    expect(roundTrip(VIEW.machineKinds, { local: "desktop" })).toEqual({ local: "desktop" })
    expect(roundTrip(VIEW.foldedMachines, ["mac-mini"])).toEqual(["mac-mini"])
    expect(VIEW.foldedProjects.serialize(["github.com/acme/vibest"])).toEqual(["github.com/acme/vibest"])
  })
})

describe("recent places", () => {
  it("treats the space a project was opened from as a space, so the project start is cleared", () => {
    expect(switchChoice("S", ["proj"], ["S"])).toBe("space")
    expect(switchChoice("proj", ["proj"], ["S"])).toBe("project")
  })
})
