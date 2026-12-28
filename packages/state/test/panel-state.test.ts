import { expect, test } from "vitest"

import type { PanelFile } from "../src/panel-file.ts"
import {
  closeItem,
  keepOnly,
  openItem,
  panelChild,
  patchPanel,
  projectPanel,
  visibleFile,
  withPullStates,
} from "../src/panel-state.ts"

const initial = projectPanel({}, "a")
const a: PanelFile = { path: "/repo/a.md", on: null }
const b: PanelFile = { path: "/repo/b.md", on: null }
const c = { path: "/repo/b.md", on: "mini" }

test("a pull request tab shows in the PRs child and closes back to the PR list", () => {
  const pull: PanelFile = {
    path: "https://github.com/shop/web/pull/25",
    on: null,
    pull: { number: 25, state: "merged" },
  }

  const panel = openItem(openItem(initial, "prs"), pull)

  expect(panelChild(panel.active)).toBe("prs")
  expect(visibleFile(panel)).toBeNull()
  expect(closeItem(panel, pull).active).toBe("prs")
})

test("a refresh updates open pull request tabs without changing preview or selection", () => {
  const kept: PanelFile = { path: "https://github.com/shop/web/pull/25", on: null, pull: { number: 25, state: "open" } }

  const preview: PanelFile = {
    path: "https://github.com/shop/web/pull/26",
    on: null,
    pull: { number: 26, state: "open" },
  }

  const panel = openItem(openItem(openItem(initial, kept), kept, true), preview)

  const states = new Map([
    [kept.path, "merged" as const],
    [preview.path, "closed" as const],
  ])

  const next = withPullStates(panel, states)

  expect(next.files.map((f) => f.pull?.state)).toEqual(["merged", "closed"])
  expect(next.preview?.pull?.state).toBe("closed")
  expect(next.active).toEqual(next.preview)
  expect(withPullStates(next, states)).toBe(next)
})

test("returning to a file tab restores its project's last inspector counts", () => {
  const first = patchPanel({ a: openItem(initial, a) }, "a", { badges: { agents: 2, issues: 5 } })
  const both = patchPanel(first, "b", { badges: { agents: 3, issues: 1 } })
  expect(projectPanel(both, "a")).toMatchObject({ active: a, badges: { agents: 2, issues: 5 } })
  expect(projectPanel(both, "b").badges).toEqual({ agents: 3, issues: 1 })
})

test("the next preview replaces only the preview; double-click keeps it", () => {
  const preview = openItem(openItem(initial, "files"), a)
  expect(preview.open).toContain("files")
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

test("Attention stands beside Overview whatever is open, and is not among the tabs that open and close", () => {
  const panel = openItem(initial, "attention")

  expect(panel).toMatchObject({ active: "attention", open: initial.open })
  expect(panelChild(panel.active)).toBe("attention")
  expect(closeItem(panel, "attention")).toEqual(panel)
  expect(keepOnly(panel, "attention")).toMatchObject({ active: "attention", open: ["overview"] })
})

test("opening files leaves Files in place and selecting it keeps the documents", () => {
  const explorer = openItem(openItem(initial, "changes"), "files")
  const kept = openItem(explorer, a, true)
  const preview = openItem(openItem(kept, "files"), b)

  expect(preview.open).toEqual(explorer.open)
  expect(openItem(preview, "files")).toMatchObject({ active: "files", files: [a, b], preview: b })
  expect(closeItem(kept, a)).toMatchObject({ active: "files", open: explorer.open })
})

test("reopening a linked document refreshes and keeps the existing preview", () => {
  const linked = { ...a, project: { directory: "/repo", label: "Demo" }, shownAt: 100 }
  const state = openItem(openItem(initial, a), linked, true)
  expect(state).toMatchObject({ active: linked, preview: null })
  expect(state.files).toEqual([linked])
  expect(openItem(state, b).files).toHaveLength(2)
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
