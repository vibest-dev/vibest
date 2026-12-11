import { describe, expect, it } from "vitest"

import type { ProjectGroup } from "../../shared/project-groups.ts"
import type { VibestProject, VibestSession } from "../../shared/vibest-model.ts"
import { projectCard } from "./project-card.ts"

const project = (machine: string, directory: string): VibestProject => ({
  id: `prj_${machine}`,
  machine,
  directory,
  repositories: [],
  changedAt: 0,
})

const session = (overrides: Partial<VibestSession>): VibestSession => ({
  id: "ses_1",
  projectId: "prj_local",
  machine: "local",
  parentId: null,
  name: "a",
  agent: "coordinator",
  harness: "pi",
  status: "idle",
  branch: "main",
  terminal: "t1",
  lastActive: null,
  finished: null,
  to: [],
  ...overrides,
})

const group = (sessions: VibestSession[]): ProjectGroup => ({
  key: "k",
  label: "shop",
  members: [
    { machine: "local", project: project("local", "/Users/me/code/shop") },
    { machine: "mac-mini", project: project("mac-mini", "/Volumes/SSD/shop") },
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
        session({ id: "a", status: "working", lastActive: 5 }),
        session({ id: "b", status: "blocked", lastActive: 9 }),
        session({ id: "c", status: "blocked", terminal: null, lastActive: 20 }),
      ]),
      "/Users/me",
    )

    expect(card.agents).toBe("2 agents running · 1 working · 1 needs you")
    expect(card.lastActive).toBe(20)
  })

  it("says no agent runs when none does", () => {
    expect(projectCard(group([session({ terminal: null })]), "/Users/me")).toMatchObject({
      agents: "No agent running",
      lastActive: null,
    })
  })
})
