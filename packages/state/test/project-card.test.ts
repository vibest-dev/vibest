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
  name: "shop",
  machine: null,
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
    expect(projectCard(group([session({ status: "working" }), session({ status: "done" })]), "/Users/me").status).toBe(
      "Working",
    )
    expect(projectCard(group([session({ status: "done" }), session({ status: "idle" })]), "/Users/me").status).toBe(
      "Done",
    )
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

  it("says that no agent runs in a project without one", () => {
    expect(projectCard(group([]), "/Users/me")).toMatchObject({
      agents: "No agent running",
      lastActive: null,
    })
  })

  it("counts the open agents as idle while none works or waits for the person", () => {
    const idle = session({ sessionId: "a", status: "idle" })
    const done = session({ sessionId: "b", status: "done" })

    expect(projectCard(group([done]), "/Users/me").agents).toBe("1 agent idle")
    expect(projectCard(group([idle, done]), "/Users/me").agents).toBe("2 agents idle")
  })

  it("does not call an agent idle while its machine is away", () => {
    const away = { ...session({ status: "working" }), away: true }

    expect(projectCard(group([away]), "/Users/me").agents).toBe("1 agent")
  })

  it("says only who waits for the person while no agent works", () => {
    const waiting = session({ sessionId: "a", status: "blocked" })
    const idle = session({ sessionId: "b", status: "idle" })

    expect(projectCard(group([waiting, idle]), "/Users/me").agents).toBe("1 needs you")
  })
})

describe("tailFolder", () => {
  it("keeps a short folder and cuts a long one to its last two parts", () => {
    expect(tailFolder("~/code/shop")).toBe("~/code/shop")
    expect(tailFolder("/private/tmp/claude-501/s/047855196667/scratchpad/demo-repo")).toBe("…/scratchpad/demo-repo")
  })
})
