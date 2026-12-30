import type { Project } from "@vibest/schema/project"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { evidencePullFile, resolveEvidenceFile } from "./evidence-resolve.ts"
import type { LookupEntry } from "./keyed-lookup.ts"

const member = (
  environmentId: string,
  projectId: string,
  directory: string,
  machine: string | null | undefined,
  label: string | null,
): ProjectMember => ({
  environmentId,
  machine,
  label,
  project: { environmentId, changedAt: 1, project: { projectId, directory, archivedAt: null, repositories: [] } },
})

const state: VibestState = {
  localEnvironmentId: "env_local",
  localKind: null,
  environments: [
    { environmentId: "env_remote", name: "m1", status: "connected", target: { type: "iroh" } },
    { environmentId: "env_down", name: "mini", status: "unreachable", target: { type: "ssh", destination: "mini" } },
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
    member("env_local", "prj_local", "/Users/me/shop", null, null),
    member("env_remote", "prj_remote", "/Users/m1/shop", undefined, "m1"),
    member("env_down", "prj_down", "/Users/mini/shop", "mini", "mini"),
  ],
  sessions: [],
  tops: [],
}

const noFolder = (): LookupEntry<Project.Folder> => ({ loading: false, value: null })

describe("evidence-resolve", () => {
  it("resolves workspace and artifact files against the exact project member", () => {
    expect(resolveEvidenceFile(state, group, "env_local", "prj_local", "docs/plan.md", false, noFolder)).toEqual({
      kind: "ready",
      file: { path: "/Users/me/shop/docs/plan.md", on: null },
    })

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

  it("refuses unmapped remote machines and disconnected environments instead of reading local disk", () => {
    expect(resolveEvidenceFile(state, group, "env_remote", "prj_remote", "README.md", false, noFolder).kind).toBe(
      "unavailable",
    )
    expect(resolveEvidenceFile(state, group, "env_down", "prj_down", "README.md", false, noFolder).kind).toBe(
      "unavailable",
    )
  })

  it("carries exact environmentId and projectId through evidencePullFile", () => {
    expect(
      evidencePullFile(
        { kind: "pull", url: "https://github.com/acme/shop/pull/41", repository: "acme/shop", number: 41 },
        "env_down",
        "prj_down",
        "mini",
      ),
    ).toEqual({
      path: "https://github.com/acme/shop/pull/41",
      on: "mini",
      pull: { number: 41, state: "open", environmentId: "env_down", projectId: "prj_down" },
    })
  })
})
