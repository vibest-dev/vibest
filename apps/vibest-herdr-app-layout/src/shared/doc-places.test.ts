import { type Comment, commentOnTextLines, commentPlaceInText, type Place, writeText } from "@vibest/state/comments"
import { LOCAL, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { PanelFile } from "@vibest/state/panel-file"
import type { VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { DocumentPlaces, FileModes } from "./doc-places.ts"
import { ReviewController } from "./review-controller.ts"

const fakeTextarea = () => {
  let text = ""

  return {
    value: () => text,
    set_value: (next: string) => {
      text = next
    },
    set_auto_grow: () => {},
    on: () => true,
    focus: () => {},
    release: () => true,
  }
}

describe("DocumentPlaces", () => {
  const log = Array.from({ length: 40 }, (_, i) => `09:41:${String(i).padStart(2, "0")}  info  step ${i + 1}`).join(
    "\n",
  )

  it("caches found and not-found places across redraws and edits, and clears on reload", () => {
    let calls = 0

    const places = new DocumentPlaces((comment, rawText, markdown): Place | null => {
      calls++

      return commentPlaceInText(comment, rawText, markdown)
    })

    const existing: Comment = {
      ...commentOnTextLines("build.log", { start: 5, end: 6 }, log)!,
      id: 1,
      text: "Check step 5",
    }

    const missing: Comment = {
      ...commentOnTextLines("build.log", { start: 10, end: 10 }, "completely different file\n".repeat(12))!,
      id: 2,
      text: "Old note",
    }

    places.sync(log, null)

    expect(places.placeOf(existing)).toEqual({ kind: "text-lines", start: 5, end: 6 })
    expect(places.placeOf(missing)).toBeNull()
    expect(calls).toBe(2)

    const typing = writeText({ comments: [existing, missing], writing: existing, seen: [], agent: null }, "Typing...")

    for (let i = 0; i < 20; i++) {
      places.sync(log, null)
      expect(places.placeOf(existing)).toEqual({ kind: "text-lines", start: 5, end: 6 })
      expect(places.placeOf(missing)).toBeNull()
      expect(places.placeOf(typing.writing!)).toEqual({ kind: "text-lines", start: 5, end: 6 })
    }

    expect(calls).toBe(2)

    const second: Comment = { ...commentOnTextLines("build.log", { start: 20, end: 21 }, log)!, id: 3, text: "New" }

    expect(places.placeOf(second)).toEqual({ kind: "text-lines", start: 20, end: 21 })
    expect(calls).toBe(3)

    const reloaded = `09:40:59  info  warmup\n${log}`

    places.sync(reloaded, null)
    expect(places.placeOf(existing)).toEqual({ kind: "text-lines", start: 6, end: 7 })
    expect(calls).toBe(4)

    places.clear()
    places.sync(reloaded, null)
    expect(places.placeOf(existing)).toEqual({ kind: "text-lines", start: 6, end: 7 })
    expect(calls).toBe(5)
  })

  it("skips building agent choices in ReviewController when there are no saved comments", () => {
    const words = fakeTextarea()
    const controller = new ReviewController(words as never, () => {})

    const session = sessionOf({
      environmentId: LOCAL,
      sessionId: "ses_1",
      projectId: "prj_1",
      title: "Lead",
      agent: "coordinator",
      directory: "/work",
      activeAt: 1000,
    })

    const state: VibestState = {
      note: "",
      localEnvironmentId: LOCAL,
      localKind: null,
      environments: [],
      projects: [projectOf({ projectId: "prj_1", environmentId: LOCAL, directory: "/work" })],
      sessions: [session],
    }

    const buildUi = () =>
      controller.ui({
        state,
        sessions: [session],
        fallbackAgent: session,
        openSessionKey: null,
        placeOf: () => null,
        onOpen: () => {},
        onSend: () => {},
      })

    controller.show("doc\0\0/work/build.log")
    expect(buildUi().agent).toBeNull()
    expect(buildUi().agentOptions).toEqual([])

    const draft = { ...commentOnTextLines("build.log", { start: 1, end: 1 }, "hello\n")!, text: "Note" }

    controller.write(draft)
    expect(buildUi().agentOptions).toEqual([])

    controller.keep()
    expect(buildUi().agent).toEqual({ name: "Lead", machine: null })
    expect(buildUi().agentOptions).toHaveLength(1)
  })
})

describe("FileModes", () => {
  it("tracks Preview and Source per open file without leaking to other files", () => {
    const modes = new FileModes()
    const readme: Pick<PanelFile, "on" | "path"> = { on: null, path: "/work/README.md" }
    const library: Pick<PanelFile, "on" | "path"> = { on: null, path: "/home/project/artifacts/summary.md" }
    const remote: Pick<PanelFile, "on" | "path"> = { on: "mini", path: "/work/README.md" }

    expect(modes.isSource(readme)).toBe(false)
    expect(modes.isSource(library)).toBe(false)

    expect(modes.toggle(readme)).toBe(true)
    expect(modes.isSource(readme)).toBe(true)
    expect(modes.isSource(library)).toBe(false)
    expect(modes.isSource(remote)).toBe(false)

    modes.set(readme, false)
    expect(modes.isSource(readme)).toBe(false)
  })
})
