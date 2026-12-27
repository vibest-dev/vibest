import { MODS_OUTDATED, NOT_CONNECTED } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { firstStart, type FirstStartFacts, pageSaysNote } from "./first-start.ts"

const fresh: FirstStartFacts = {
  note: "",
  installed: null,
  talked: false,
  usedBefore: false,
  projects: 0,
  middle: "nothing",
}

const stopped: FirstStartFacts = { ...fresh, note: NOT_CONNECTED, installed: true, talked: null }

describe("the first start", () => {
  it("asks for a folder in the popup and behind it, on a computer without a project", () => {
    expect(firstStart(fresh)).toEqual({ vibest: "ready", popup: true, page: "folder" })
  })

  it("opens the project that is there behind the popup, and then leaves its page alone", () => {
    expect(firstStart({ ...fresh, projects: 1 })).toMatchObject({ popup: true, page: "last-project" })
    expect(firstStart({ ...fresh, projects: 1, middle: "page" })).toMatchObject({ popup: true, page: null })
  })

  it("never shows the popup once there was a conversation, or before Vibest has answered", () => {
    expect(firstStart({ ...fresh, talked: true })).toMatchObject({ popup: false, page: "folder" })
    expect(firstStart({ ...fresh, talked: null }).popup).toBe(false)
  })

  it("says first that Vibest does not run or is not installed", () => {
    expect(firstStart(stopped)).toEqual({ vibest: "stopped", popup: true, page: "stopped" })
    expect(firstStart({ ...stopped, installed: false })).toEqual({ vibest: "missing", popup: true, page: "missing" })
    expect(firstStart({ ...stopped, installed: null })).toEqual({ vibest: "looking", popup: true, page: "looking" })
  })

  it("shows only the page while Vibest cannot be asked, to a person who opened a project before", () => {
    expect(firstStart({ ...stopped, usedBefore: true })).toMatchObject({ popup: false, page: "stopped" })
    expect(firstStart({ ...stopped, usedBefore: true, installed: false }).popup).toBe(false)
  })

  it("says it in place of a start page, and never over a terminal", () => {
    expect(firstStart({ ...stopped, middle: "page" }).page).toBe("stopped")
    expect(firstStart({ ...stopped, middle: "terminal" }).page).toBeNull()
    expect(firstStart({ ...fresh, middle: "terminal" }).page).toBeNull()
  })

  it("waits without words while it connects or the spaces load", () => {
    expect(firstStart({ ...fresh, note: "Connecting…" })).toEqual({ vibest: "waiting", popup: false, page: "waiting" })
    expect(firstStart({ ...fresh, note: "Connecting…", middle: "page" }).page).toBeNull()
    expect(firstStart({ ...fresh, projects: 1, middle: "loading" }).page).toBe("waiting")
  })

  it("says that the layout does not match, without a popup", () => {
    expect(firstStart({ ...fresh, note: MODS_OUTDATED })).toMatchObject({ popup: false, page: "mismatched" })
  })

  it("leaves the note beside Projects away only while the middle says it", () => {
    expect(pageSaysNote(firstStart(stopped))).toBe(true)
    expect(pageSaysNote(firstStart({ ...stopped, middle: "terminal" }))).toBe(false)
    expect(pageSaysNote(firstStart({ ...fresh, note: "Connecting…" }))).toBe(false)
  })
})
