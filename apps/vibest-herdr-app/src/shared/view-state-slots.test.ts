import { describe, expect, it } from "vitest"

import type { PanelFile } from "./panel-file.ts"
import { CACHE, rememberedPlaces, SIGNAL, type Slot, storedOrLegacy, switchChoice, VIEW } from "./view-state-slots.ts"

const roundTrip = <T>(slot: Slot<T>, value: T): T => slot.parse(slot.serialize(value))

describe("view state slots", () => {
  it("declares every key once", () => {
    const keys = [...Object.values(VIEW).map((slot) => slot.key), ...Object.values(CACHE), ...Object.values(SIGNAL)]

    expect(new Set(keys).size).toBe(keys.length)
  })

  it("falls back to each setting's default when nothing is stored", () => {
    expect(VIEW.projectTabs.parse(null)).toEqual({ byProject: {} })
    expect(VIEW.panelTabs.parse(null)).toEqual(["overview", "agents", "changes"])
    expect(VIEW.panelFiles.parse("")).toEqual([])
    expect(VIEW.inspectorTab.parse(null)).toBe("overview")
    expect(VIEW.shownFile.parse(null)).toBeNull()
    expect(VIEW.issuesView.parse(null)).toBe("board")
    expect(VIEW.filesTreeOpen.parse(null)).toBe(true)
    expect(VIEW.projectMarks.parse("")).toEqual({})
    expect(VIEW.machineKinds.parse("")).toEqual({})
    expect(VIEW.machineIcons.parse(null)).toEqual({})
    expect(VIEW.foldedMachines.parse(null)).toEqual([])
    expect(VIEW.recentProjects.parse(null)).toEqual([])
    expect(VIEW.feedSessions.parse("local:ses_1")).toEqual([])
  })

  it("reads the values the mods stored before", () => {
    expect(VIEW.issuesView.parse("list")).toBe("list")
    expect(VIEW.issuesView.parse("other")).toBe("board")
    expect(VIEW.filesTreeOpen.parse("0")).toBe(false)
    expect(VIEW.filesTreeOpen.parse("1")).toBe(true)
    expect(VIEW.inspectorTab.parse("notes")).toBe("notes")
    expect(VIEW.inspectorTab.parse("files")).toBe("overview")
    expect(VIEW.panelTabs.parse(`["issues","overview","issues"]`)).toEqual(["overview", "issues"])
    expect(VIEW.machineIcons.parse(`{"local":"laptop"}`)).toEqual({ local: "laptop" })
    expect(VIEW.foldedMachines.parse(`["mac-mini"]`)).toEqual(["mac-mini"])
    expect(VIEW.foldedMachines.parse("not json")).toEqual([])
    expect(VIEW.recentProjects.parse(["a", "b"])).toEqual(["a", "b"])
  })

  it("stores each setting so that it reads back the same", () => {
    const file: PanelFile = { path: "/r/a.ts", on: null }

    expect(roundTrip(VIEW.panelTabs, ["overview", "notes", "files"])).toEqual(["overview", "notes", "files"])
    expect(roundTrip(VIEW.panelFiles, [file])).toEqual([file])
    expect(roundTrip(VIEW.shownFile, file)).toEqual(file)
    expect(VIEW.shownFile.serialize(null)).toBeNull()
    expect(roundTrip(VIEW.inspectorTab, "issues")).toBe("issues")
    expect(roundTrip(VIEW.issuesView, "list")).toBe("list")
    expect(roundTrip(VIEW.filesTreeOpen, false)).toBe(false)
    expect(roundTrip(VIEW.machineKinds, { local: "desktop" })).toEqual({ local: "desktop" })
    expect(roundTrip(VIEW.foldedMachines, ["mac-mini"])).toEqual(["mac-mini"])
    expect(roundTrip(VIEW.feedSessions, ["local:ses_1"])).toEqual(["local:ses_1"])
    expect(VIEW.filesTreeOpen.serialize(true)).toBe("1")
  })
})

describe("storedOrLegacy", () => {
  it("keeps the shared value when there is one", () => {
    expect(storedOrLegacy("list", "board")).toEqual({ stored: "list", adopt: false })
    expect(storedOrLegacy(["a"], "x")).toEqual({ stored: ["a"], adopt: false })
  })

  it("adopts a mod's old value when nothing is shared yet", () => {
    expect(storedOrLegacy(null, "list")).toEqual({ stored: "list", adopt: true })
    expect(storedOrLegacy("", "list")).toEqual({ stored: "list", adopt: true })
  })

  it("adopts nothing when the mod never stored it", () => {
    expect(storedOrLegacy(null, null)).toEqual({ stored: null, adopt: false })
    expect(storedOrLegacy(null, "")).toEqual({ stored: null, adopt: false })
  })
})

describe("recent places", () => {
  it("reads each stored list on its own, with no earlier list kept", () => {
    expect(VIEW.recentPlaces.parse(["s", "p"])).toEqual(["s", "p"])
    expect(VIEW.recentPlaces.parse(["p"])).toEqual(["p"])
  })

  it("moves the place just used to the front and leaves an unchanged list alone", () => {
    const places = ["s", "p"]

    expect(rememberedPlaces(places, "s", 8)).toBe(places)
    expect(rememberedPlaces(places, "p", 8)).toEqual(["p", "s"])
    expect(rememberedPlaces(["a", "b", "c"], "d", 2)).toEqual(["d", "a"])
  })

  it("treats the space a project was opened from as a space, so the project start is cleared", () => {
    expect(switchChoice("S", ["proj"], ["S"])).toBe("space")
    expect(switchChoice("proj", ["proj"], ["S"])).toBe("project")
  })
})
