import type { Project } from "@vibest/schema/project"
import type { Evidence } from "@vibest/state/evidence"
import { issueFile, type PanelFile } from "@vibest/state/panel-file"
import {
  closeEvidence,
  isKeptTab,
  listOpen,
  openEvidence,
  openItem,
  type PanelState,
  projectPanel,
  returnToOverview,
  showsItem,
} from "@vibest/state/panel-state"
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
          repositories: [
            {
              path: "/Users/me/shop",
              remotes: [{ name: "origin", url: "https://github.com/me/shop.git" }],
            },
          ],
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

const makeHost = () => {
  let panel: PanelState = projectPanel({}, "env_local:prj_local")
  const errors: string[] = []

  const host: OverviewPanelHost = {
    openEvidence: (item) => {
      panel = openEvidence(panel, item)
    },
    isKept: (item) => isKeptTab(panel, item),
    shows: (item) => showsItem(panel, item),
    closeEvidence: (item) => {
      panel = closeEvidence(panel, item)
    },
    returnToOverview: (item) => {
      panel = returnToOverview(panel, item)
    },
    error: (title) => {
      errors.push(title)
    },
  }

  return {
    host,
    errors,
    panel: () => panel,
    setPanel: (next: PanelState) => {
      panel = next
    },
  }
}

describe("OverviewEvidence", () => {
  it("opens documents, artifacts, pulls, and issues as preview tabs and closes owned previews on fold", () => {
    const h = makeHost()
    const evidence = new OverviewEvidence(h.host)
    const owner = "env_local:att_1"

    const artifact: Evidence = {
      id: "doc-prices.md",
      label: "prices.md",
      detail: "artifacts/prices.md",
      kind: { kind: "document", path: "prices.md", artifact: true },
      issue: null,
    }

    evidence.toggleEvidence(
      owner,
      "env_local:prj_local",
      state,
      group,
      "env_local",
      "prj_local",
      artifact,
      () => ({ loading: false, value: folder }),
      () => undefined,
    )

    expect(evidence.isEvidenceOpen(owner, artifact)).toBe(true)
    expect(listOpen(h.panel(), "library")).toBeNull()
    expect(h.panel().files).toHaveLength(1)

    evidence.closeOwner(owner)
    expect(h.panel().active).toBe("overview")
    expect(h.panel().files).toEqual([])
    expect(evidence.isEvidenceOpen(owner, artifact)).toBe(false)
  })

  it("focuses an already-kept tab without duplicating or closing it, and drops a previously owned preview", () => {
    const h = makeHost()
    const evidence = new OverviewEvidence(h.host)
    const owner = "env_local:att_1"

    const keptFile: PanelFile = {
      path: "/home/.vibest/projects/prj_local/artifacts/prices.md",
      on: null,
      project: { directory: "/home/.vibest/projects/prj_local", label: "shop" },
    }

    h.setPanel(openItem(openItem(h.panel(), keptFile, true), "overview"))

    const pull: Evidence = {
      id: "pull-me-shop-41",
      label: "#41",
      detail: "https://github.com/me/shop/pull/41",
      kind: { kind: "pull", url: "https://github.com/me/shop/pull/41", repository: "me/shop", number: 41 },
      issue: null,
    }

    const artifact: Evidence = {
      id: "doc-prices.md",
      label: "prices.md",
      detail: "artifacts/prices.md",
      kind: { kind: "document", path: "prices.md", artifact: true },
      issue: null,
    }

    evidence.toggleEvidence(
      owner,
      "env_local:prj_local",
      state,
      group,
      "env_local",
      "prj_local",
      pull,
      () => ({ loading: false, value: folder }),
      () => undefined,
    )
    expect(h.panel().files).toHaveLength(2)

    evidence.toggleEvidence(
      owner,
      "env_local:prj_local",
      state,
      group,
      "env_local",
      "prj_local",
      artifact,
      () => ({ loading: false, value: folder }),
      () => undefined,
    )
    expect(h.panel().active).toEqual(keptFile)
    expect(h.panel().files).toEqual([keptFile])
    expect(isKeptTab(h.panel(), keptFile)).toBe(true)

    evidence.closeOwner(owner)
    expect(h.panel().files).toEqual([keptFile])
    expect(isKeptTab(h.panel(), keptFile)).toBe(true)
  })

  it("completes a pending artifact open once the project folder finishes loading and cancels if folded first", () => {
    const h = makeHost()
    const evidence = new OverviewEvidence(h.host)
    const owner = "env_local:att_1"

    const artifact: Evidence = {
      id: "doc-plan.md",
      label: "plan.md",
      detail: "artifacts/plan.md",
      kind: { kind: "document", path: "plan.md", artifact: true },
      issue: null,
    }

    evidence.toggleEvidence(
      owner,
      "env_local:prj_local",
      state,
      group,
      "env_local",
      "prj_local",
      artifact,
      () => ({ loading: true, value: null }),
      () => undefined,
    )
    expect(h.panel().files).toEqual([])

    evidence.resolvePending(owner, state, group, () => ({ loading: false, value: folder }))
    expect(h.panel().files).toHaveLength(1)
    expect(evidence.isEvidenceOpen(owner, artifact)).toBe(true)

    evidence.closeOwner(owner)
    evidence.toggleIssue(owner, "env_local:prj_local", { issueId: "iss_8", number: 8, environmentId: "env_local" })
    expect(h.panel().active).toEqual(issueFile("env_local", { issueId: "iss_8", number: 8 }))
    evidence.closeOwner(owner)
    expect(h.panel().active).toBe("overview")
    expect(h.panel().files).toEqual([])
  })
})
