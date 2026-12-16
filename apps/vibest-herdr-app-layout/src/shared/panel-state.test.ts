import { expect, test } from "vitest"

import type { PanelFile } from "./panel-file.ts"
import { closeItem, keepOnly, openItem, panelChild, projectPanel } from "./panel-state.ts"

const initial = projectPanel({}, "a")
const a: PanelFile = { path: "/repo/a.md", on: null }
const b: PanelFile = { path: "/repo/b.md", on: null }
const c = { path: "/repo/b.md", on: "mini" }

test("the next preview replaces only the preview; double-click keeps it", () => {
  const preview = openItem(openItem(initial, "files"), a)
  expect(preview.open).not.toContain("files")
  expect(preview.preview).toEqual(a)
  const next = openItem(preview, b)
  expect(next.files).toEqual([b])
  const kept = openItem(next, b, true)
  expect(kept.preview).toBeNull()
  const several = openItem(openItem(kept, a), c)
  expect(several.files).toEqual([b, c])
  expect(openItem(several, b).preview).toEqual(c)
  expect(closeItem(several, c)).toMatchObject({ active: b, preview: null, files: [b] })
  expect(keepOnly(several, b)).toMatchObject({ active: b, open: ["overview"], preview: null, files: [b] })
})

test("a Library file uses the viewer and returns to the library when closed", () => {
  const file = { ...a, project: { directory: "/repo", label: "Demo" } }
  const state = openItem(openItem(initial, "library"), file)
  expect(panelChild(state.active)).toBe("files")
  const back = closeItem(state, file)
  expect(back.active).toBe("library")
  expect(panelChild(back.active)).toBe("agents")
  expect(closeItem(back, "library").active).toBe("issues")
})
