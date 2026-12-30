import { describe, expect, it } from "vitest"

import { environmentOf, LOCAL, MINI, projectOf, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import { projectGroups } from "../src/project-groups.ts"
import { activateProjectTab, EMPTY_PROJECT_TABS, renameProjectTab, sessionTabKey } from "../src/project-tabs.ts"
import { type SidebarRow, sidebarRows, type SidebarRowsInput } from "../src/sidebar-rows.ts"
import type { ProjectTerminal } from "../src/space-tabs.ts"
import type { VibestSession, VibestState } from "../src/vibest-model.ts"

const KEY = "github.com/acme/shop"
const SITE = "github.com/acme/site"

const agent = (sessionId: string, title: string, fields: SessionFields = {}): VibestSession =>
  sessionOf({ sessionId, title, projectId: "shop", harness: "pi", address: `t-${sessionId}`, ...fields })

const project = (projectId: string, identity: string, environmentId = LOCAL) =>
  projectOf({ projectId, environmentId, directory: `/${projectId}`, repositories: [{ path: "/", identity }] })

const stateOf = (sessions: readonly VibestSession[], fields: Partial<VibestState> = {}): VibestState => ({
  note: "",
  localEnvironmentId: LOCAL,
  localKind: null,
  environments: [],
  projects: [project("shop", KEY), project("site", SITE)],
  sessions,
  ...fields,
})

const inputOf = (
  state: VibestState,
  fields: {
    readonly folded?: readonly string[]
    readonly shown?: string
    readonly pinned?: readonly string[]
    readonly terminals?: readonly ProjectTerminal[]
  } = {},
): SidebarRowsInput => {
  const groups = projectGroups(state)
  const group = groups.find((g) => g.sessions.some((s) => s.session.sessionId === fields.shown))

  const tabs = groups
    .flatMap((g) => state.sessions.filter((s) => s.parent === null && g.sessions.includes(s)).map((s) => ({ g, s })))
    .reduce(
      (all, { g, s: { session } }) =>
        activateProjectTab(all, g.key, {
          kind: "session",
          environmentId: session.environmentId,
          sessionId: session.sessionId,
          title: session.title,
          topLevel: true,
          running: session.environmentId === LOCAL,
        }),
      EMPTY_PROJECT_TABS,
    )

  return {
    state,
    groups,
    tabs,
    foldedProjects: fields.folded ?? [],
    terminals: fields.terminals ?? [],
    pinnedTerminals: new Set(fields.pinned?.map((id) => `t-${id}`)),
    selected: group ? { group, top: group.tops.find((s) => s.session.sessionId === fields.shown) ?? null } : null,
  }
}

const words = (rows: readonly SidebarRow[]): string[] =>
  rows.map((row) =>
    [
      row.kind === "project" ? row.group.label : `- ${row.title}`,
      row.kind === "project" ? row.fold : null,
      row.status === "idle" ? null : row.status,
      row.active ? "in use" : null,
    ]
      .filter((part) => part !== null)
      .join(", "),
  )

const drawn = (input: SidebarRowsInput): string[] => words(sidebarRows(input).projects)

const PLAN = agent("a", "Plan", { status: "working" })
const REVIEW = agent("b", "Review", { status: "blocked", harness: "grok" })
const DOCS = agent("c", "Docs")

const shell = (id: string, title: string, fields: Partial<ProjectTerminal> = {}): ProjectTerminal => ({
  tabId: `tb-${id}`,
  spaceId: "vibest-shop",
  projectKey: KEY,
  member: { environmentId: LOCAL, label: null, machine: null, project: project("shop", KEY) },
  terminal: `t-${id}`,
  title,
  program: "Terminal",
  status: "idle",
  active: false,
  ...fields,
})

describe("sidebarRows", () => {
  it("draws a project with no agent or one agent as one line, with nothing to fold", () => {
    const input = inputOf(stateOf([agent("s", "Home page", { projectId: "site", status: "done" })]), { shown: "s" })

    expect(drawn(input)).toEqual(["shop", "site, done, in use"])
    expect(sidebarRows(input).projects[1]).toMatchObject({ loneAgent: { title: "Home page", harness: "pi" } })
  })

  it("looks up the helpers of hundreds of conversations without going through every agent for each", () => {
    let looks = 0

    const sessions = Array.from({ length: 300 }, (_, n) => {
      const session = agent(
        `s${n}`,
        `Agent ${n}`,
        n % 2 === 1 ? { parentSessionId: `s${n - 1}`, status: "working" } : {},
      )

      const { parent } = session

      return Object.defineProperty({ ...session }, "parent", {
        get: () => {
          looks++

          return parent
        },
      })
    })

    const input = inputOf(stateOf(sessions))
    looks = 0
    const rows = sidebarRows(input).projects.filter((row) => row.kind === "session")

    expect(looks).toBeLessThanOrEqual(1500)
    expect(rows.map((row) => row.status)).toEqual(Array(150).fill("working"))
  })

  it("lists every agent of an open project by default, and leaves the words to the rows", () => {
    expect(drawn(inputOf(stateOf([PLAN, REVIEW, DOCS]), { shown: "a" }))).toEqual([
      "shop, open",
      "- Plan, working, in use",
      "- Review, blocked",
      "- Docs",
      "site",
    ])
  })

  it("keeps only the row in use of a folded project, with the loudest word of the hidden rows", () => {
    const state = stateOf([PLAN, REVIEW, DOCS])

    expect(drawn(inputOf(state, { folded: [KEY], shown: "a" }))).toEqual([
      "shop, folded, blocked",
      "- Plan, working, in use",
      "site",
    ])
    expect(drawn(inputOf(state, { folded: [KEY], shown: "b" }))).toEqual([
      "shop, folded, working",
      "- Review, blocked, in use",
      "site",
    ])
    expect(drawn(inputOf(state, { folded: [KEY] }))).toEqual(["shop, folded, blocked", "site"])
    expect(sidebarRows(inputOf(state, { folded: [KEY] })).projects[0]).toMatchObject({
      folded: [{ title: "Plan" }, { title: "Review" }, { title: "Docs" }],
    })
  })

  it("shows working on a folded project while one agent works and another is done", () => {
    const done = agent("d", "Finished", { status: "done" })
    const state = stateOf([PLAN, done])

    expect(drawn(inputOf(state))).toEqual(["shop, open", "- Plan, working", "- Finished, done", "site"])
    expect(drawn(inputOf(state, { folded: [KEY] }))).toEqual(["shop, folded, working", "site"])
  })

  it("raises the project while it shows no agent of its own, as on its start page", () => {
    const input = inputOf(stateOf([PLAN, DOCS]))

    expect(drawn({ ...input, selected: { group: input.groups[0]!, top: null } })).toEqual([
      "shop, open, in use",
      "- Plan, working",
      "- Docs",
      "site",
    ])
  })

  it("lets a row speak for the helpers of its agent, which have no row", () => {
    const helper = agent("h", "Check links", { parentSessionId: "c", status: "blocked" })

    expect(drawn(inputOf(stateOf([PLAN, DOCS, helper])))).toEqual([
      "shop, open",
      "- Plan, working",
      "- Docs, blocked",
      "site",
    ])
  })

  it("shows working when a lead rests and its helper works, keeping needs-you, error, and unread done ahead", () => {
    const workingHelper = agent("h", "Checkout", { parentSessionId: "lead", status: "working" })
    const blockedHelper = agent("hb", "Review", { parentSessionId: "lead", status: "blocked" })
    const doneHelper = agent("hd", "Notices", { parentSessionId: "lead", status: "done" })

    expect(drawn(inputOf(stateOf([agent("lead", "Lead"), workingHelper])))).toEqual(["shop, working", "site"])
    expect(drawn(inputOf(stateOf([agent("lead", "Lead", { status: "done" }), workingHelper])))).toEqual([
      "shop, done",
      "site",
    ])
    expect(drawn(inputOf(stateOf([agent("lead", "Lead", { status: "error" }), workingHelper])))).toEqual([
      "shop, error",
      "site",
    ])
    expect(drawn(inputOf(stateOf([agent("lead", "Lead", { status: "done" }), blockedHelper])))).toEqual([
      "shop, blocked",
      "site",
    ])
    expect(drawn(inputOf(stateOf([agent("lead", "Lead"), doneHelper])))).toEqual(["shop", "site"])
  })

  it("moves a pinned agent out of its project, which then speaks only for the rows it still has", () => {
    const state = stateOf([PLAN, REVIEW, DOCS])
    const rows = sidebarRows(inputOf(state, { folded: [KEY], pinned: ["b"], shown: "b" }))

    expect(words(rows.pinned)).toEqual(["- Review, blocked, in use"])
    expect(words(rows.projects)).toEqual(["shop, folded, working", "site"])
    expect(rows.pinned).toMatchObject([{ projectLabel: "shop" }])
  })

  it("moves the whole line of a project whose only agent is pinned", () => {
    const rows = sidebarRows(inputOf(stateOf([PLAN]), { pinned: ["a"], shown: "a" }))

    expect(words(rows.pinned)).toEqual(["shop, working, in use"])
    expect(words(rows.projects)).toEqual(["site"])
  })

  it("leaves a plain line for a project whose agents are all pinned", () => {
    const rows = sidebarRows(inputOf(stateOf([PLAN, DOCS]), { pinned: ["a", "c"] }))

    expect(words(rows.pinned)).toEqual(["- Plan, working", "- Docs"])
    expect(words(rows.projects)).toEqual(["shop", "site"])
  })

  it("lists the terminals of a project after its agents, and folds, pins and raises them alike", () => {
    const state = stateOf([PLAN])
    const terminals = [shell("x", "Terminal 1"), shell("y", "server", { active: true })]

    expect(drawn(inputOf(state, { terminals }))).toEqual([
      "shop, open",
      "- Plan, working",
      "- Terminal 1",
      "- server, in use",
      "site",
    ])
    expect(drawn(inputOf(state, { folded: [KEY], terminals }))).toEqual([
      "shop, folded, working",
      "- server, in use",
      "site",
    ])
    expect(words(sidebarRows(inputOf(state, { terminals, pinned: ["x"] })).pinned)).toEqual(["- Terminal 1"])
  })

  it("gives a project with only a terminal a row for it", () => {
    expect(drawn(inputOf(stateOf([]), { terminals: [shell("x", "Terminal 1")] }))).toEqual([
      "shop, open",
      "- Terminal 1",
      "site",
    ])
  })

  it("keeps the agent of a machine that is away, with the reason, and lets it close", () => {
    const state = stateOf([PLAN, agent("m", "Relay", { environmentId: MINI })], {
      projects: [project("shop", KEY), project("shop", KEY, MINI)],
      environments: [environmentOf(MINI, "mini", "unreachable", "mini did not answer")],
    })

    expect(sidebarRows(inputOf(state)).projects.slice(1)).toMatchObject([
      { title: "Plan", label: null, down: null, closable: false },
      { title: "Relay", label: "mini", down: "mini did not answer", closable: true },
    ])
  })

  it("shows a renamed session's custom name in place of the live title", () => {
    const state = stateOf([PLAN, agent("b", "Build")])
    const base = inputOf(state)
    const renamed = renameProjectTab(base.tabs, KEY, sessionTabKey(PLAN.session), "Release plan")

    expect(drawn({ ...base, tabs: renamed })).toEqual(["shop, open", "- Release plan, working", "- Build", "site"])
  })
})
