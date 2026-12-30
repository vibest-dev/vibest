import type { Project } from "@vibest/schema/project"
import { attentionLink } from "@vibest/state/attention-links"
import { environmentOf, issueOf, LOCAL, MINI, projectOf } from "@vibest/state/fakes/vibest-mock"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import {
  attentionFilePlan,
  inPlaceAttentionLinks,
  linkDisplayName,
  parseConfinedFileOutput,
  parseFileTarget,
  resolveIssueLink,
} from "./attention-links-resolve.ts"

const state: VibestState = {
  note: "",
  localEnvironmentId: LOCAL,
  localKind: null,
  environments: [environmentOf(MINI, "mini", "unreachable", "mini is disconnected")],
  projects: [],
  sessions: [],
}

const group: ProjectGroup = {
  key: "vibest",
  label: "vibest",
  name: "vibest",
  machine: null,
  members: [
    {
      environmentId: LOCAL,
      machine: null,
      label: null,
      project: projectOf({ projectId: "prj_1", environmentId: LOCAL, directory: "/work/vibest" }),
    },
    {
      environmentId: MINI,
      machine: "mini",
      label: "mini",
      project: projectOf({ projectId: "prj_2", environmentId: MINI, directory: "/mini/vibest" }),
    },
  ],
  sessions: [],
  tops: [],
}

const folder: Project.Folder = {
  directory: "/home/.vibest/projects/prj_1",
  preferences: "/home/.vibest/projects/prj_1/preferences.md",
  notes: "/home/.vibest/projects/prj_1/notes.md",
  artifacts: "/home/.vibest/projects/prj_1/artifacts",
  memory: "/home/.vibest/projects/prj_1/memory",
}

describe("parseFileTarget", () => {
  it("extracts line anchors from hash and colon suffixes", () => {
    expect(parseFileTarget("src/app.ts#L12-L20")).toEqual({ barePath: "src/app.ts", lineStart: 12 })
    expect(parseFileTarget("src/app.ts:42:5")).toEqual({ barePath: "src/app.ts", lineStart: 42 })
    expect(parseFileTarget("artifacts/plan.md")).toEqual({ barePath: "artifacts/plan.md", lineStart: null })
  })
})

describe("attentionFilePlan", () => {
  it("searches the project folder first, then session worktree, then repository root", () => {
    const plan = attentionFilePlan(state, group, LOCAL, "prj_1", "/work/wt-1", "artifacts/notes.md", () => ({
      loading: false,
      value: folder,
    }))

    expect(plan).toEqual({
      kind: "probe",
      on: null,
      roots: ["/home/.vibest/projects/prj_1", "/work/wt-1", "/work/vibest"],
      candidates: [
        "/home/.vibest/projects/prj_1/artifacts/notes.md",
        "/work/wt-1/artifacts/notes.md",
        "/work/vibest/artifacts/notes.md",
      ],
      lineStart: null,
      projectDir: "/home/.vibest/projects/prj_1",
      groupLabel: "vibest",
    })
  })

  it("reports loading while the project folder has not arrived and unavailable when disconnected", () => {
    const loading = attentionFilePlan(state, group, LOCAL, "prj_1", null, "notes.md", () => ({
      loading: true,
      value: null,
    }))

    expect(loading).toEqual({ kind: "loading" })

    const away = attentionFilePlan(state, group, MINI, "prj_2", null, "notes.md", () => ({
      loading: false,
      value: null,
    }))

    expect(away).toEqual({ kind: "unavailable", why: "mini is disconnected" })
  })
})

describe("parseConfinedFileOutput", () => {
  it("marks files under the project folder as project files and rejects folders", () => {
    expect(
      parseConfinedFileOutput(
        "1\0file\0/home/.vibest/projects/prj_1/artifacts/spec.md",
        "artifacts/spec.md",
        null,
        "/home/.vibest/projects/prj_1",
        "vibest",
        null,
      ),
    ).toEqual({
      kind: "ready",
      file: {
        path: "/home/.vibest/projects/prj_1/artifacts/spec.md",
        on: null,
        project: { directory: "/home/.vibest/projects/prj_1", label: "vibest" },
      },
      lineStart: null,
    })

    expect(parseConfinedFileOutput("1\0folder\0/work/vibest/src", "src", null, null, "vibest", null)).toEqual({
      kind: "missing",
      why: "src is a folder.",
    })
  })
})

describe("inPlaceAttentionLinks and display helpers", () => {
  it("keeps documents, pictures, pulls and issues while excluding web and html pages", () => {
    const links = inPlaceAttentionLinks([
      "See [page](artifacts/demo.html), [doc](artifacts/spec.md), [shot](artifacts/ui.png), [pr](https://github.com/acme/vibest/pull/42), [issue](I-17), and [site](https://example.com).",
    ])

    expect(links.map((link) => link.kind)).toEqual(["document", "picture", "pull", "issue"])
    expect(
      linkDisplayName(
        links[2]!,
        [
          {
            url: "https://github.com/acme/vibest/pull/42",
            repository: "Acme/Vibest",
            number: 42,
            title: "Attention view",
            state: "open",
            branch: "feat",
            additions: 10,
            deletions: 2,
            updatedAt: 0,
            blockers: [],
            progress: [],
            agent: null,
          },
        ],
        [],
        [],
      ),
    ).toBe("#42 Attention view")
  })

  it("resolves issue links by number or id within the item's project", () => {
    const issue = issueOf(17, "in_progress", { projectId: "prj_1", title: "Fix layout" })

    expect(resolveIssueLink([issue], [], LOCAL, "prj_1", attentionLink("I-17")!)).toEqual({
      issueId: issue.issueId,
      number: 17,
      environmentId: LOCAL,
    })
    expect(resolveIssueLink([issue], [], LOCAL, "prj_1", attentionLink(`issue:${issue.issueId}`)!)).toEqual({
      issueId: issue.issueId,
      number: 17,
      environmentId: LOCAL,
    })
  })
})
