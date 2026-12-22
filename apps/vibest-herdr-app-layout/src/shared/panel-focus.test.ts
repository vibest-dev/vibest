import { describe, expect, it } from "vitest"

import {
  anyPanelFocused,
  isRecentClose,
  keepsPanelFocus,
  parsePanelFocus,
  pressedBelow,
  updatePanelFocus,
} from "./panel-focus-state.ts"

describe("panel focus state", () => {
  it("parses valid focus maps and ignores empty, false, or corrupt payloads", () => {
    expect(parsePanelFocus("")).toEqual({})
    expect(parsePanelFocus("not-json")).toEqual({})
    expect(parsePanelFocus("[]")).toEqual({})
    expect(parsePanelFocus('{"files":true,"agents":false,"other":"yes"}')).toEqual({ files: true })
  })

  it("updates per-mod focus flags only when changed and tracks overall focus", () => {
    const start = {}
    const same = updatePanelFocus(start, "files", false)

    expect(same).toEqual({ next: start, changed: false })
    expect(anyPanelFocused(same.next)).toBe(false)

    const focusedFiles = updatePanelFocus(start, "files", true)

    expect(focusedFiles).toEqual({ next: { files: true }, changed: true })
    expect(anyPanelFocused(focusedFiles.next)).toBe(true)

    const repeated = updatePanelFocus(focusedFiles.next, "files", true)

    expect(repeated.changed).toBe(false)

    const both = updatePanelFocus(focusedFiles.next, "panel-tabs", true)

    expect(both).toEqual({ next: { files: true, "panel-tabs": true }, changed: true })

    const blurredFiles = updatePanelFocus(both.next, "files", false)

    expect(blurredFiles).toEqual({ next: { "panel-tabs": true }, changed: true })
    expect(anyPanelFocused(blurredFiles.next)).toBe(true)

    const none = updatePanelFocus(blurredFiles.next, "panel-tabs", false)

    expect(none).toEqual({ next: {}, changed: true })
    expect(anyPanelFocused(none.next)).toBe(false)
  })

  it("tells a press in the panel under the tab strip from a press elsewhere", () => {
    const strip = { width: 400, height: 34 }

    expect(pressedBelow({ x: 120, y: 300 }, strip)).toBe(true)
    expect(pressedBelow({ x: -50, y: 300 }, strip)).toBe(false)
    expect(pressedBelow({ x: 120, y: -10 }, strip)).toBe(false)
    expect(pressedBelow(undefined, strip)).toBe(false)
  })

  it("forgets the click in the panel once the panel is hidden", () => {
    expect(keepsPanelFocus("split")).toBe(true)
    expect(keepsPanelFocus("panel")).toBe(true)
    expect(keepsPanelFocus("hidden")).toBe(false)
    expect(keepsPanelFocus("chat")).toBe(false)
  })

  it("dedupes cmd-w within the recent close window", () => {
    expect(isRecentClose(0, 1000)).toBe(false)
    expect(isRecentClose(1000, 1000)).toBe(true)
    expect(isRecentClose(1000, 1150)).toBe(true)
    expect(isRecentClose(1000, 1151)).toBe(false)
    expect(isRecentClose(1200, 1000)).toBe(false)
  })
})
