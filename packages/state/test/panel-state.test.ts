import { expect, test } from "vitest"

import { issueFile, type PanelFile } from "../src/panel-file.ts"
import {
  clickTab,
  closeEvidence,
  closeItem,
  isKeptTab,
  keepOnly,
  listBack,
  listOpen,
  listShown,
  normalizePanels,
  openEvidence,
  openItem,
  panelChild,
  patchPanel,
  projectPanel,
  replacePanel,
  selectItem,
  showsItem,
  toggleList,
  visibleFile,
  withPullStates,
} from "../src/panel-state.ts"

const initial = projectPanel({}, "a")
const a: PanelFile = { path: "/repo/a.md", on: null }
const b: PanelFile = { path: "/repo/b.md", on: null }
const c = { path: "/repo/b.md", on: "mini" }

test("a pull request opens inside the PRs tab and keeps as its own tab on double-click", () => {
  const pull: PanelFile = {
    path: "https://github.com/shop/web/pull/25",
    on: null,
    pull: { number: 25, state: "merged" },
  }

  const inList = openItem(initial, pull)
  expect(inList.active).toBe("prs")
  expect(panelChild(inList.active)).toBe("prs")
  expect(listOpen(inList, "prs")).toEqual(pull)
  expect(inList.files).toEqual([])
  expect(listOpen(clickTab(inList, "prs", true), "prs")).toBeNull()

  const kept = openItem(inList, pull, true)
  expect(kept.active).toEqual(pull)
  expect(listOpen(kept, "prs")).toBeNull()
  expect(panelChild(kept.active)).toBe("prs")
  expect(visibleFile(kept)).toBeNull()
  expect(closeItem(kept, pull).active).toBe("prs")
})

test("a refresh updates pull request states in both the PRs list page and kept tabs", () => {
  const kept: PanelFile = { path: "https://github.com/shop/web/pull/25", on: null, pull: { number: 25, state: "open" } }

  const beside: PanelFile = {
    path: "https://github.com/shop/web/pull/26",
    on: null,
    pull: { number: 26, state: "open" },
  }

  const panel = openItem(openItem(initial, kept, true), beside)

  const states = new Map([
    [kept.path, "merged" as const],
    [beside.path, "closed" as const],
  ])

  const next = withPullStates(panel, states)

  expect(next.files.map((f) => f.pull?.state)).toEqual(["merged"])
  expect(listOpen(next, "prs")?.pull?.state).toBe("closed")
  expect(next.active).toBe("prs")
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

test("a panel saved with the old Attention tab comes back with Overview", () => {
  const saved = JSON.parse(
    JSON.stringify({ ...initial, active: "attention", open: ["overview", "attention", "agents"] }),
  )

  expect(projectPanel({ a: saved }, "a")).toMatchObject({ active: "overview", open: ["overview", "agents"] })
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

test("a Library file opens inside Library, hides and shows its list, and keeps as a viewer tab on double-click", () => {
  const file = { ...a, project: { directory: "/repo", label: "Demo" } }
  const opened = openItem(initial, file)
  expect(opened.active).toBe("library")
  expect(panelChild(opened.active)).toBe("agents")
  expect(listOpen(opened, "library")).toEqual(file)
  expect(listShown(opened, "library")).toBe(true)

  const hidden = toggleList(opened, "library")
  expect(listShown(hidden, "library")).toBe(false)
  expect(listOpen(listBack(hidden, "library"), "library")).toBeNull()

  const kept = openItem(opened, file, true)
  expect(kept.active).toEqual(file)
  expect(panelChild(kept.active)).toBe("files")
  expect(listOpen(kept, "library")).toBeNull()
  const back = closeItem(kept, file)
  expect(back.active).toBe("library")
  expect(panelChild(back.active)).toBe("agents")
  expect(closeItem(back, "library").active).toBe("issues")
})

test("an issue opens inside Issues, returns on active tab click, and keeps in agents child on double-click", () => {
  const file = issueFile("env_1", { issueId: "iss_1", number: 7 })
  const opened = openItem(initial, file)
  expect(opened.active).toBe("issues")
  expect(listOpen(opened, "issues")).toEqual(file)
  expect(clickTab(opened, "issues", false)).toEqual(opened)
  expect(listOpen(clickTab(opened, "issues", true), "issues")).toBeNull()

  const kept = openItem(opened, file, true)
  expect(kept.active).toEqual(file)
  expect(panelChild(kept.active)).toBe("agents")
  expect(visibleFile(kept)).toBeNull()
  expect(closeItem(kept, file).active).toBe("issues")
})

test("stored preview tabs of issues, PRs, and library documents migrate once on decode", () => {
  const doc: PanelFile = { path: "/repo/plan.md", on: null, project: { directory: "/repo", label: "Demo" } }
  const saved = { ...initial, open: ["overview", "agents", "issues"] as const, files: [doc], preview: doc, active: doc }
  const migrated = projectPanel(normalizePanels({ a: saved }), "a")

  expect(migrated.preview).toBeNull()
  expect(migrated.files).toEqual([])
  expect(migrated.active).toBe("library")
  expect(migrated.open).toContain("library")
  expect(listOpen(migrated, "library")).toEqual(doc)
})

test("Back, active tab click, and keeping clear the sole open list item across stored JSON round trips", () => {
  const items: readonly (readonly ["issues" | "prs" | "library", PanelFile])[] = [
    ["issues", issueFile("env_1", { issueId: "iss_1", number: 7 })],
    ["prs", { path: "https://github.com/shop/web/pull/25", on: null, pull: { number: 25, state: "open" } }],
    ["library", { path: "/repo/plan.md", on: null, project: { directory: "/repo", label: "Demo" } }],
  ]

  const persist = (panels: Record<string, ReturnType<typeof projectPanel>>) =>
    normalizePanels(JSON.parse(JSON.stringify(panels)))

  for (const [tab, file] of items) {
    let panels = persist(replacePanel({}, "a", openItem(projectPanel({}, "a"), file)))
    expect(listOpen(projectPanel(panels, "a"), tab)).toEqual(file)

    panels = persist(replacePanel(panels, "a", listBack(projectPanel(panels, "a"), tab)))
    expect(listOpen(projectPanel(panels, "a"), tab)).toBeNull()

    panels = persist(patchPanel(panels, "a", listBack(openItem(projectPanel(panels, "a"), file), tab)))
    expect(listOpen(projectPanel(panels, "a"), tab)).toBeNull()

    panels = persist(replacePanel(panels, "a", openItem(projectPanel(panels, "a"), file)))
    panels = persist(replacePanel(panels, "a", clickTab(projectPanel(panels, "a"), tab, true)))
    expect(listOpen(projectPanel(panels, "a"), tab)).toBeNull()

    panels = persist(replacePanel(panels, "a", openItem(projectPanel(panels, "a"), file)))
    panels = persist(replacePanel(panels, "a", openItem(projectPanel(panels, "a"), file, true)))
    expect(listOpen(projectPanel(panels, "a"), tab)).toBeNull()
    expect(projectPanel(panels, "a").active).toEqual(file)
  }
})

test("selecting or closing a kept issue, PR, or library tab keeps its neighbour as a tab without touching the list page", () => {
  const cases: readonly (readonly ["issues" | "prs" | "library", PanelFile, PanelFile, PanelFile])[] = [
    [
      "issues",
      issueFile("env_1", { issueId: "iss_2", number: 2 }),
      issueFile("env_1", { issueId: "iss_3", number: 3 }),
      issueFile("env_1", { issueId: "iss_4", number: 4 }),
    ],
    [
      "prs",
      { path: "https://github.com/shop/web/pull/2", on: null, pull: { number: 2, state: "open" } },
      { path: "https://github.com/shop/web/pull/3", on: null, pull: { number: 3, state: "open" } },
      { path: "https://github.com/shop/web/pull/4", on: null, pull: { number: 4, state: "open" } },
    ],
    [
      "library",
      { path: "/repo/a.md", on: null, project: { directory: "/repo", label: "Demo" } },
      { path: "/repo/b.md", on: null, project: { directory: "/repo", label: "Demo" } },
      { path: "/repo/c.md", on: null, project: { directory: "/repo", label: "Demo" } },
    ],
  ]

  for (const [tab, first, second, listed] of cases) {
    let state = openItem(initial, first, true)
    state = openItem(state, second, true)
    state = openItem(state, listed, false)
    expect(state.active).toBe(tab)
    expect(listOpen(state, tab)).toEqual(listed)

    const returned = selectItem(state, second)
    expect(returned.active).toEqual(second)
    expect(listOpen(returned, tab)).toEqual(listed)

    const closed = closeItem(returned, second)
    expect(closed.active).toEqual(first)
    expect(listOpen(closed, tab)).toEqual(listed)
    expect(closed.files).toEqual([first])
  }
})

test("evidence opens as a preview tab without touching list pages, replaces only its preview, and never closes kept tabs", () => {
  const libraryA: PanelFile = {
    path: "/repo/notes.md",
    on: null,
    project: { directory: "/repo", label: "Demo" },
  }

  const artifactB: PanelFile = {
    path: "/repo/artifacts/spec.md",
    on: null,
    project: { directory: "/repo", label: "Demo" },
  }

  const pullA: PanelFile = {
    path: "https://github.com/shop/web/pull/10",
    on: null,
    pull: { number: 10, state: "open" },
  }

  const pullB: PanelFile = {
    path: "https://github.com/shop/web/pull/41",
    on: "mini",
    pull: { number: 41, state: "open", environmentId: "env_mini", projectId: "prj_mini" },
  }

  const roundTrip = (state: ReturnType<typeof projectPanel>) =>
    projectPanel(normalizePanels(JSON.parse(JSON.stringify({ a: state }))), "a")

  const withLibraryA = openItem(initial, libraryA)
  const openedArtifact = roundTrip(openEvidence(withLibraryA, artifactB))
  expect(openedArtifact.active).toEqual({ ...artifactB, evidence: true })
  expect(openedArtifact.preview).toEqual({ ...artifactB, evidence: true })
  expect(openedArtifact.files).toEqual([{ ...artifactB, evidence: true }])
  expect(listOpen(openedArtifact, "library")).toEqual(libraryA)
  expect(showsItem(openedArtifact, artifactB)).toBe(true)
  expect(isKeptTab(openedArtifact, artifactB)).toBe(false)

  const withPullA = openItem(openedArtifact, pullA)
  const replacedByPull = roundTrip(openEvidence(withPullA, pullB))
  expect(replacedByPull.active).toEqual({ ...pullB, evidence: true })
  expect(replacedByPull.preview).toEqual({ ...pullB, evidence: true })
  expect(replacedByPull.files).toEqual([{ ...pullB, evidence: true }])
  expect(listOpen(replacedByPull, "prs")).toEqual(pullA)
  expect(listOpen(replacedByPull, "library")).toEqual(libraryA)

  const closedPreview = roundTrip(closeEvidence(replacedByPull, pullB))
  expect(closedPreview.active).toBe("overview")
  expect(closedPreview.files).toEqual([])
  expect(closedPreview.preview).toBeNull()
  expect(listOpen(closedPreview, "prs")).toEqual(pullA)
  expect(listOpen(closedPreview, "library")).toEqual(libraryA)

  const fromEmpty = roundTrip(openEvidence(initial, artifactB))
  expect(fromEmpty.active).toEqual({ ...artifactB, evidence: true })
  expect(listOpen(fromEmpty, "library")).toBeNull()
  expect(closeEvidence(fromEmpty, artifactB)).toMatchObject({ active: "overview", files: [], preview: null })

  const keptFromEvidence = roundTrip(openItem(fromEmpty, fromEmpty.active, true))
  expect(keptFromEvidence.active).toEqual(artifactB)
  expect(keptFromEvidence.preview).toBeNull()
  expect(isKeptTab(keptFromEvidence, artifactB)).toBe(true)

  const focusedKept = roundTrip(openEvidence(openItem(keptFromEvidence, "overview"), artifactB))
  expect(focusedKept.active).toEqual(artifactB)
  expect(isKeptTab(focusedKept, artifactB)).toBe(true)
  expect(listOpen(focusedKept, "library")).toBeNull()

  const closedKept = roundTrip(closeEvidence(focusedKept, artifactB))
  expect(closedKept.active).toBe("overview")
  expect(closedKept.files).toEqual([artifactB])
})
