import { describe, expect, it } from "vitest"

import { LOCAL, MINI, projectOf, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import { projectCard, tailFolder } from "../src/project-card.ts"
import type { ProjectGroup } from "../src/project-groups.ts"
import type { VibestProject, VibestSession } from "../src/vibest-model.ts"

const project = (environmentId: string, directory: string): VibestProject =>
  projectOf({
    projectId: `prj_${environmentId}`,
    environmentId,
    directory,
    repositories: [],
    archivedAt: null,
    changedAt: 0,
  })

const session = (overrides: SessionFields): VibestSession =>
  sessionOf({
    sessionId: "ses_1",
    projectId: "prj_local",
    environmentId: LOCAL,
    parentSessionId: null,
    title: "a",
    agent: "coordinator",
    harness: "pi",
    status: "idle",
    branch: "main",
    address: "t1",
    activeAt: 0,
    to: [],
    ...overrides,
  })

const group = (sessions: VibestSession[]): ProjectGroup => ({
  key: "k",
  label: "shop",
  members: [
    { environmentId: LOCAL, machine: null, label: null, project: project(LOCAL, "/Users/me/code/shop") },
    { environmentId: MINI, machine: "hc-mini", label: "mac-mini", project: project(MINI, "/Volumes/SSD/shop") },
  ],
  sessions,
  tops: sessions,
})

describe("projectCard", () => {
  it("names each machine with its folder, the local one under ~", () => {
    expect(projectCard(group([]), "/Users/me").places).toEqual([
      { machine: "This computer", folder: "~/code/shop", iconMachine: null },
      { machine: "mac-mini", folder: "/Volumes/SSD/shop", iconMachine: "hc-mini" },
    ])
  })

  it("keys a connected remote with no hc alias by its environment id, so it does not get the local icon", () => {
    const g = group([])
    const remote: ProjectGroup = { ...g, members: [{ ...g.members[1]!, machine: undefined }] }

    expect(projectCard(remote, "/Users/me").places[0]?.iconMachine).toBe(MINI)
  })

  it("names the project status, telling a session that needs the person from one that failed", () => {
    expect(projectCard(group([session({ status: "blocked" })]), "/Users/me").status).toBe("Needs you")
    expect(projectCard(group([session({ status: "error" })]), "/Users/me").status).toBe("Error")
    expect(projectCard(group([]), "/Users/me").status).toBeNull()
  })

  it("counts only the agents that work, whatever runtime holds them, and beside them those that wait for the person", () => {
    const card = projectCard(
      group([
        session({ sessionId: "a", status: "working", activeAt: 5 }),
        session({ sessionId: "b", status: "blocked", activeAt: 9 }),
        session({ sessionId: "c", status: "blocked", address: null, activeAt: 20 }),
        session({ sessionId: "d", status: "idle" }),
        session({ sessionId: "e", status: "done" }),
      ]),
      "/Users/me",
    )

    expect(card.agents).toBe("1 agent running · 2 need you")
    expect(card.lastActive).toBe(20)
  })

  it("says no agent runs when none does", () => {
    expect(projectCard(group([]), "/Users/me")).toMatchObject({
      agents: "No agent running",
      lastActive: null,
    })
  })

  it("says no agent runs once the last one finished, though its session is still open", () => {
    expect(projectCard(group([session({ status: "done" })]), "/Users/me").agents).toBe("No agent running")
    expect(projectCard(group([session({ status: "blocked" })]), "/Users/me").agents).toBe(
      "No agent running · 1 needs you",
    )
  })
})

describe("tailFolder", () => {
  it("keeps a short folder and cuts a long one to its last two parts", () => {
    expect(tailFolder("~/code/shop")).toBe("~/code/shop")
    expect(tailFolder("/private/tmp/claude-501/s/047855196667/scratchpad/demo-repo")).toBe("…/scratchpad/demo-repo")
  })
})
