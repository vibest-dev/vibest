import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { evidencePullFile, resolveEvidenceFile } from "./evidence-resolve.ts"

const state: VibestState = {
  localEnvironmentId: "env_local",
  localKind: null,
  environments: [
    {
      environmentId: "env_remote",
      name: "m1",
      status: "connected",
      target: { type: "iroh" },
    },
    {
      environmentId: "env_down",
      name: "mini",
      status: "unreachable",
      target: { type: "ssh", destination: "mini" },
    },
  ],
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
          repositories: [],
        },
      },
    },
    {
      environmentId: "env_remote",
      machine: undefined,
      label: "m1",
      project: {
        environmentId: "env_remote",
        changedAt: 1,
        project: {
          projectId: "prj_remote",
          directory: "/Users/m1/shop",
          archivedAt: null,
          repositories: [],
        },
      },
    },
    {
      environmentId: "env_down",
      machine: "mini",
      label: "mini",
      project: {
        environmentId: "env_down",
        changedAt: 1,
        project: {
          projectId: "prj_down",
          directory: "/Users/mini/shop",
          archivedAt: null,
          repositories: [],
        },
      },
    },
  ],
  sessions: [],
  tops: [],
}

describe("evidence-resolve", () => {
  it("resolves workspace and artifact files against the exact project member", () => {
    const doc = resolveEvidenceFile(state, group, "env_local", "prj_local", "docs/plan.md", false, () => ({
      loading: false,
      value: null,
    }))

    expect(doc).toEqual({ kind: "ready", file: { path: "/Users/me/shop/docs/plan.md", on: null } })

    const artifact = resolveEvidenceFile(state, group, "env_local", "prj_local", "delivery/prices.md", true, () => ({
      loading: false,
      value: {
        directory: "/home/.vibest/projects/prj_local",
        preferences: "/home/.vibest/projects/prj_local/preferences.md",
        artifacts: "/home/.vibest/projects/prj_local/artifacts",
        memory: "/home/.vibest/projects/prj_local/memory",
        notes: "/home/.vibest/projects/prj_local/notes.md",
      },
    }))

    expect(artifact).toEqual({
      kind: "ready",
      file: {
        path: "/home/.vibest/projects/prj_local/artifacts/delivery/prices.md",
        on: null,
        project: { directory: "/home/.vibest/projects/prj_local", label: "shop" },
      },
    })
  })

  it("refuses unmapped remote machines and disconnected environments instead of falling back to local disk", () => {
    const unmapped = resolveEvidenceFile(state, group, "env_remote", "prj_remote", "README.md", false, () => ({
      loading: false,
      value: null,
    }))

    expect(unmapped.kind).toBe("unavailable")

    const disconnected = resolveEvidenceFile(state, group, "env_down", "prj_down", "README.md", false, () => ({
      loading: false,
      value: null,
    }))

    expect(disconnected.kind).toBe("unavailable")
  })

  it("carries exact environmentId and projectId through evidencePullFile", () => {
    const file = evidencePullFile(
      { kind: "pull", url: "https://github.com/acme/shop/pull/41", repository: "acme/shop", number: 41 },
      "env_down",
      "prj_down",
      "mini",
    )

    expect(file).toEqual({
      path: "https://github.com/acme/shop/pull/41",
      on: "mini",
      pull: { number: 41, state: "open", environmentId: "env_down", projectId: "prj_down" },
    })
  })
})
