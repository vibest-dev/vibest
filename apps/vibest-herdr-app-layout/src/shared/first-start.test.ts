import { LAYOUT_TOO_OLD, NOT_CONNECTED, VIBEST_TOO_OLD } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { firstStart, type FirstStartFacts, noteLeadsToPage, pageSaysNote } from "./first-start.ts"
import { viewShown } from "./project-space.ts"

const fresh: FirstStartFacts = {
  note: "",
  installed: null,
  talked: false,
  usedBefore: false,
  projects: 0,
  middle: "nothing",
  hub: false,
  asked: false,
}

const stopped: FirstStartFacts = { ...fresh, note: NOT_CONNECTED, installed: true, talked: null }

describe("the first start", () => {
  it("asks for a folder in the popup and behind it, on a computer without a project", () => {
    expect(firstStart(fresh)).toMatchObject({ vibest: "ready", popup: true, page: "folder" })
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
    expect(firstStart(stopped)).toMatchObject({ vibest: "stopped", popup: true, page: "stopped" })
    expect(firstStart({ ...stopped, installed: false })).toMatchObject({
      vibest: "missing",
      popup: true,
      page: "missing",
    })
    expect(firstStart({ ...stopped, installed: null })).toMatchObject({
      vibest: "looking",
      popup: true,
      page: "looking",
    })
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
    expect(firstStart({ ...fresh, note: "Connecting…" })).toMatchObject({
      vibest: "waiting",
      popup: false,
      page: "waiting",
    })
    expect(firstStart({ ...fresh, note: "Connecting…", middle: "page" }).page).toBeNull()
    expect(firstStart({ ...fresh, projects: 1, middle: "loading" }).page).toBe("waiting")
  })

  it("says which of layout and Vibest is too old, without a popup", () => {
    expect(firstStart({ ...fresh, note: LAYOUT_TOO_OLD })).toMatchObject({ popup: false, page: "layout-old" })
    expect(firstStart({ ...fresh, note: VIBEST_TOO_OLD })).toMatchObject({ popup: false, page: "vibest-old" })
  })

  it("leaves the note beside Projects away only while the middle says it", () => {
    expect(pageSaysNote(firstStart(stopped))).toBe(true)
    expect(pageSaysNote(firstStart({ ...stopped, middle: "terminal" }))).toBe(false)
    expect(pageSaysNote(firstStart({ ...fresh, note: "Connecting…" }))).toBe(false)
  })

  it("leads from the note to Start Vibest over a terminal, under Attention, and with no project", () => {
    for (const over of [{ middle: "terminal" }, { hub: true }, { middle: "terminal", projects: 1 }] as const) {
      const facts = { ...stopped, usedBefore: true, ...over }

      expect(pageSaysNote(firstStart(facts))).toBe(false)
      expect(noteLeadsToPage(firstStart(facts))).toBe(true)
    }

    expect(noteLeadsToPage(firstStart(stopped))).toBe(false)
    expect(noteLeadsToPage(firstStart({ ...fresh, projects: 1, hub: true }))).toBe(false)
  })

  it.each([
    { chosen: "hub", over: { hub: true } },
    { chosen: "space", over: { middle: "terminal" } },
  ] as const)(
    "covers the chosen $chosen with Start Vibest, and shows it again once Vibest answers",
    ({ chosen, over }) => {
      const before = { ...stopped, usedBefore: true, projects: 1, ...over }
      const during = { ...before, asked: true }

      const shown = [before, during, { ...during, note: "" }].map((facts) =>
        viewShown(facts.hub, firstStart(facts).page, null, []),
      )

      expect(shown).toEqual([chosen, "first", chosen])
    },
  )
})
