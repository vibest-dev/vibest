import { describe, expect, it } from "vitest"

import type { ProjectGroup } from "../../shared/project-groups.ts"
import { LOCAL, MINI, projectOf, type SessionFields, sessionOf } from "../../shared/vibest-mock.ts"
import type { VibestProject, VibestSession } from "../../shared/vibest-model.ts"
import { projectCard } from "./project-card.ts"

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
    activeAt: null,
    finishedTurns: null,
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
  activity: "idle",
})

describe("projectCard", () => {
  it("names each machine with its folder, the local one under ~", () => {
    expect(projectCard(group([]), "/Users/me").places).toEqual([
      { machine: "This computer", folder: "~/code/shop" },
      { machine: "mac-mini", folder: "/Volumes/SSD/shop" },
    ])
  })

  it("counts only running agents, and says which work and which wait for the person", () => {
    const card = projectCard(
      group([
        session({ sessionId: "a", status: "working", activeAt: 5 }),
        session({ sessionId: "b", status: "blocked", activeAt: 9 }),
        session({ sessionId: "c", status: "blocked", address: null, activeAt: 20 }),
      ]),
      "/Users/me",
    )

    expect(card.agents).toBe("2 agents running · 1 working · 1 needs you")
    expect(card.lastActive).toBe(20)
  })

  it("says no agent runs when none does", () => {
    expect(projectCard(group([session({ address: null })]), "/Users/me")).toMatchObject({
      agents: "No agent running",
      lastActive: null,
    })
  })
})
