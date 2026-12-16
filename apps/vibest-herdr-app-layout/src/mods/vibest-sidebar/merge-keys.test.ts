import { describe, expect, it } from "vitest"

import { type Keys, mergeKeys } from "./merge-keys.ts"

const mods = new Set(["vibest-sidebar", "vibest-topbar"])

const shipped: Keys = {
  "layout:vibest": {
    "ctrl-tab": "vibest-sidebar.switch",
    "ctrl-shift-tab": "vibest-sidebar.switch-back",
    "cmd-w": "vibest-sidebar.close_start_panel_or_space_tab",
    "cmd-shift-w": "vibest-sidebar.close-pane",
    "cmd-t": "vibest-topbar.new",
    "cmd-n": "vibest-topbar.new",
    "cmd-1": "vibest-topbar.tab:1",
    "cmd-2": "vibest-topbar.tab:2",
    "cmd-3": "vibest-topbar.tab:3",
    "cmd-4": "vibest-topbar.tab:4",
    "cmd-5": "vibest-topbar.tab:5",
    "cmd-6": "vibest-topbar.tab:6",
    "cmd-7": "vibest-topbar.tab:7",
    "cmd-8": "vibest-topbar.tab:8",
    "cmd-9": "vibest-topbar.tab:9",
    "ctrl-1": "vibest-sidebar.project:1",
    "ctrl-2": "vibest-sidebar.project:2",
    "ctrl-3": "vibest-sidebar.project:3",
    "ctrl-4": "vibest-sidebar.project:4",
    "ctrl-5": "vibest-sidebar.project:5",
    "ctrl-6": "vibest-sidebar.project:6",
    "ctrl-7": "vibest-sidebar.project:7",
    "ctrl-8": "vibest-sidebar.project:8",
    "ctrl-9": "vibest-sidebar.project:9",
    "cmd-d": "terminal",
    "cmd-shift-d": "terminal",
  },
}

const previous: Keys = {
  "layout:vibest": {
    "ctrl-tab": "vibest-projects.switch",
    "ctrl-shift-tab": "vibest-projects.switch-back",
    "cmd-w": "vibest-projects.close-tab",
    "cmd-shift-w": "vibest-projects.close-pane",
    "cmd-t": "vibest-topbar.new",
    "cmd-n": "vibest-topbar.new-menu",
    "cmd-1": "vibest-topbar.tab:1",
    "cmd-2": "vibest-topbar.tab:2",
    "cmd-3": "vibest-topbar.tab:3",
    "cmd-4": "vibest-topbar.tab:4",
    "cmd-5": "vibest-topbar.tab:5",
    "cmd-6": "vibest-topbar.tab:6",
    "cmd-7": "vibest-topbar.tab:7",
    "cmd-8": "vibest-topbar.tab:8",
    "cmd-9": "vibest-topbar.tab:9",
    "ctrl-1": "vibest-projects.project:1",
    "ctrl-2": "vibest-projects.project:2",
    "ctrl-3": "vibest-projects.project:3",
    "ctrl-4": "vibest-projects.project:4",
    "ctrl-5": "vibest-projects.project:5",
    "ctrl-6": "vibest-projects.project:6",
    "ctrl-7": "vibest-projects.project:7",
    "ctrl-8": "vibest-projects.project:8",
    "ctrl-9": "vibest-projects.project:9",
    "cmd-d": "terminal",
    "cmd-shift-d": "terminal",
  },
}

describe("mergeKeys", () => {
  it("adds vibest's sections and keys without replacing a binding to an action that exists", () => {
    const mine = { global: { "ctrl-tab": "tab.next" }, "layout:vibest": { "ctrl-tab": "tab.next" } }
    const give = { "layout:vibest": { "ctrl-tab": "vibest-sidebar.recent", "ctrl-1": "x" } }

    expect(mergeKeys(mine, give, mods)).toEqual({
      keys: { global: { "ctrl-tab": "tab.next" }, "layout:vibest": { "ctrl-tab": "tab.next", "ctrl-1": "x" } },
      kept: ["layout:vibest ctrl-tab"],
    })
    expect(mergeKeys({ global: {} }, give, mods).keys["layout:vibest"]).toEqual(give["layout:vibest"])
  })

  it("replaces the previous shipped keys whose mod is no longer shipped", () => {
    const merged = mergeKeys(previous, shipped, mods)

    expect(merged.keys["layout:vibest"]).toEqual({ ...shipped["layout:vibest"], "cmd-n": "vibest-topbar.new-menu" })
    expect(merged.kept).toEqual(["layout:vibest cmd-n"])
  })

  it("drops a binding to a missing vibest mod when the shipped keys have none", () => {
    const mine = { "layout:vibest": { "ctrl-0": "vibest-projects.extra", "ctrl-9": "terminal" } }
    const give = { "layout:vibest": { "ctrl-9": "vibest-sidebar.project:9" } }

    expect(mergeKeys(mine, give, mods)).toEqual({
      keys: { "layout:vibest": { "ctrl-9": "terminal" } },
      kept: ["layout:vibest ctrl-9"],
    })
  })

  it("keeps herdr bindings and mods vibest does not own", () => {
    const mine = { "layout:win98": { f6: "win98.start", f7: "context.next", "ctrl-1": "unknown-mod.go" } }

    expect(mergeKeys(mine, shipped, mods)).toEqual({
      keys: {
        "layout:win98": mine["layout:win98"],
        "layout:vibest": shipped["layout:vibest"],
      },
      kept: [],
    })
  })
})
