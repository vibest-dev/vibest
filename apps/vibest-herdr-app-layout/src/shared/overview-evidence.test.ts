import type { Project } from "@vibest/schema/project"
import type { Evidence } from "@vibest/state/evidence"
import type { PanelFile } from "@vibest/state/panel-file"
import { closeEvidence, isKeptTab, openEvidence, openItem, projectPanel, showsItem } from "@vibest/state/panel-state"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { OverviewEvidence, type OverviewPanelHost } from "./overview-evidence.ts"

const state: VibestState = {
  localEnvironmentId: "env_local",
  localKind: null,
  environments: [],
  projects: [],
  sessions: [],
  note: "",
}

const group: ProjectGroup = {
  key: "shop",
  label: "shop",
  name: "shop",
  machine: null,
  members: [
    {
      environmentId: "env_local",
      machine: null,
      label: null,
      project: {
        environmentId: "env_local",
        changedAt: 1,
        project: {
          projectId: "prj_local",
          directory: "/Users/me/shop",
          archivedAt: null,
          repositories: [{ path: "/Users/me/shop", identity: "github.com/me/shop" }],
        },
      },
    },
  ],
  sessions: [],
  tops: [],
}

const folder: Project.Folder = {
  directory: "/home/.vibest/projects/prj_local",
  preferences: "/home/.vibest/projects/prj_local/preferences.md",
  artifacts: "/home/.vibest/projects/prj_local/artifacts",
  memory: "/home/.vibest/projects/prj_local/memory",
  notes: "/home/.vibest/projects/prj_local/notes.md",
}

const docEvidence: Evidence = {
  id: "doc-prices.md",
  label: "prices.md",
  detail: "artifacts/prices.md",
  kind: { kind: "document", path: "prices.md", artifact: true },
}

const pullEvidence: Evidence = {
  id: "pull-me-shop-41",
  label: "#41",
  detail: "https://github.com/me/shop/pull/41",
  kind: { kind: "pull", url: "https://github.com/me/shop/pull/41", repository: "me/shop", number: 41 },
}

const makeHarness = () => {
  let panel = projectPanel({}, "env_local:prj_local")

  const host: OverviewPanelHost = {
    openEvidence: (item) => {
      panel = openEvidence(panel, item)
    },
    isKept: (item) => isKeptTab(panel, item),
    shows: (item) => showsItem(panel, item),
    closeEvidence: (item) => {
      panel = closeEvidence(panel, item)
    },
    error: () => undefined,
  }

  return {
    evidence: new OverviewEvidence(host),
    panel: () => panel,
    keepFile: (file: PanelFile) => {
      panel = openItem(openItem(panel, file, true), "overview")
    },
  }
}

describe("OverviewEvidence", () => {
  it("drops an owned preview when switching to an already-kept tab and preserves kept tabs on owner close", () => {
    const h = makeHarness()
    const owner = "env_local:att_1"

    const keptFile: PanelFile = {
      path: "/home/.vibest/projects/prj_local/artifacts/prices.md",
      on: null,
      project: { directory: "/home/.vibest/projects/prj_local", label: "shop" },
    }

    h.keepFile(keptFile)
    h.evidence.toggleEvidence(
      owner,
      "k",
      state,
      group,
      "env_local",
      "prj_local",
      pullEvidence,
      () => ({ loading: false, value: folder }),
      () => undefined,
    )
    expect(h.panel().files).toHaveLength(2)

    h.evidence.toggleEvidence(
      owner,
      "k",
      state,
      group,
      "env_local",
      "prj_local",
      docEvidence,
      () => ({ loading: false, value: folder }),
      () => undefined,
    )
    expect(h.panel().active).toEqual(keptFile)
    expect(h.panel().files).toEqual([keptFile])

    h.evidence.closeOwner(owner)
    expect(h.panel().files).toEqual([keptFile])
  })

  it("finishes a pending artifact open once its folder arrives and cancels if the owner closes first", () => {
    const h = makeHarness()
    const owner = "env_local:att_1"

    h.evidence.toggleEvidence(
      owner,
      "k",
      state,
      group,
      "env_local",
      "prj_local",
      docEvidence,
      () => ({ loading: true, value: null }),
      () => undefined,
    )
    expect(h.panel().files).toEqual([])

    h.evidence.resolvePending(owner, state, group, () => ({ loading: false, value: folder }))
    expect(h.evidence.isEvidenceOpen(owner, docEvidence)).toBe(true)

    h.evidence.closeOwner(owner)
    expect(h.panel().active).toBe("overview")
    expect(h.panel().files).toEqual([])

    h.evidence.toggleEvidence(
      owner,
      "k",
      state,
      group,
      "env_local",
      "prj_local",
      docEvidence,
      () => ({ loading: true, value: null }),
      () => undefined,
    )
    h.evidence.closeOwner(owner)
    h.evidence.resolvePending(owner, state, group, () => ({ loading: false, value: folder }))
    expect(h.panel().files).toEqual([])
  })
})
