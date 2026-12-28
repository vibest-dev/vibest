import type { Project } from "@vibest/schema/project"

import { environmentOf } from "../../fakes/vibest-mock.ts"
import {
  agentLine,
  artifactFile,
  artifactRelPath,
  environmentNote,
  failedBundle,
  focusCardTarget,
  loadedBundle,
  mayRead,
  overviewUnknown,
  type ProjectBundle,
  projectOfflineEnvironments,
  steadyAgents,
  withFeedIssues,
} from "../../src/panel-data.ts"
import { cardIssues, type FocusItem, projectRows, type VibestIssue } from "../../src/project-focus.ts"
import { type IssueUpdate, type SessionRef, sessionKey, type VibestEnvironment } from "../../src/vibest-model.ts"
import { DEVBOX, id, issue, LOCAL, MINI } from "../scenarios.ts"
import { answers } from "./case.ts"
import { groupOf, type Scenario, sessionIn, sessionRef, watched } from "./scenario.ts"

const VIBEST = "github.com/acme/vibest"

const reads = answers("mayRead", (i: { scenario: Scenario; note: string; project: string; environmentId: string }) => {
  const state = { ...watched(i.scenario), note: i.note }
  const member = groupOf(i.scenario, i.project).members.find((each) => each.environmentId === i.environmentId)!

  return mayRead(state, state.harnesses, member)
})

const unknown = answers(
  "overviewUnknown",
  (i: { scenario: Scenario; project: string | null; bundle: ProjectBundle | null }) =>
    overviewUnknown(i.project === null ? null : groupOf(i.scenario, i.project).members[0]!, i.bundle),
)

const updated = answers(
  "withFeedIssues",
  (i: { bundle: ProjectBundle; projectId: string; updates: readonly IssueUpdate[] }) =>
    withFeedIssues(i.bundle, i.projectId, i.updates)?.issues.map(({ issueId, status }) => ({ issueId, status })),
)

const agents = answers("steadyAgents", (i: { scenario: Scenario; project: string }) =>
  steadyAgents(projectRows(groupOf(i.scenario, i.project)), []).map((card) => sessionKey(card.session.session)),
)

const named = answers("cardIssues", (i: { issues: readonly VibestIssue[] }) =>
  cardIssues(i.issues).map((each) => each.number),
)

const line = answers(
  "agentLine",
  (i: { room: number; gap: number; issues: readonly number[]; more: number; branch: number }) =>
    agentLine(i.room, i.gap, i.issues, i.more, i.branch),
)

const opens = answers(
  "focusCardTarget",
  (i: { scenario: Scenario; kind: FocusItem["kind"]; session: SessionRef | null }) => {
    const session = i.session === null ? null : sessionIn(i.scenario, i.session)
    const target = focusCardTarget({ id: "item", title: "", detail: "", kind: i.kind, session })

    return target === null || target === "issues" ? target : sessionKey(target.session)
  },
)

const artifact = answers("artifactRelPath", (i: { ref: string }) => artifactRelPath(i.ref))

const file = answers(
  "artifactFile",
  (i: { folder: Project.Folder; rel: string; machine: string | null; label: string }) =>
    artifactFile(i.folder, i.rel, i.machine, i.label),
)

const note = answers("environmentNote", (i: { environments: readonly VibestEnvironment[]; name: string }) =>
  environmentNote(
    i.environments,
    i.environments.find((each) => each.name === i.name)!,
  ),
)

const offline = answers(
  "projectOfflineEnvironments",
  (i: { scenario: Scenario; project: string; environments: readonly VibestEnvironment[] }) =>
    projectOfflineEnvironments(groupOf(i.scenario, i.project), i.environments).map((each) => each.name),
)

const reading: ProjectBundle = {
  memberKey: `${LOCAL}:${id("prj", 1)}`,
  directory: "/Users/me/code/vibest",
  environmentId: LOCAL,
  loading: true,
  issues: [],
  loadFailed: false,
  info: null,
  notes: null,
  loadedAt: 0,
}

const loaded = loadedBundle(reading, { issues: [issue(1, 1, "todo", [])], info: null, notes: "# Notes" }, 5)

const mini = environmentOf(MINI, "mac-mini", "unreachable", "ssh timed out")
const vps = environmentOf("00000000-0000-4000-8000-000000000004", "vps", "needs_login", "ssh refused the key")
const devbox = environmentOf(DEVBOX, "devbox", "unreachable", "devbox runs an older vibest")

export const panelData = () => [
  reads("a project is read once its machine has answered", {
    scenario: "machines",
    note: "",
    project: VIBEST,
    environmentId: MINI,
  }),
  reads("nothing is read while the client is not connected", {
    scenario: "machines",
    note: "Connecting…",
    project: VIBEST,
    environmentId: LOCAL,
  }),
  unknown("without a project the panel says so", { scenario: "machines", project: null, bundle: null }),
  unknown("until the project is read the overview says it is loading", {
    scenario: "machines",
    project: VIBEST,
    bundle: reading,
  }),
  unknown("a project that was read is shown while it is read again", {
    scenario: "machines",
    project: VIBEST,
    bundle: { ...loaded, loading: true },
  }),
  unknown("a project that could not be read shows what is known", {
    scenario: "machines",
    project: VIBEST,
    bundle: failedBundle(reading),
  }),
  updated("an issue that changed is replaced", {
    bundle: loaded,
    projectId: id("prj", 1),
    updates: [{ ...issue(1, 1, "done", [], 2), environmentId: LOCAL }],
  }),
  updated("an issue of the project on another machine is not taken", {
    bundle: loaded,
    projectId: id("prj", 1),
    updates: [{ ...issue(1, 1, "done", [], 2), environmentId: MINI }],
  }),
  agents("Agents lists the newest first, whatever they are doing, so a row stays in its place", {
    scenario: "focus",
    project: "h/cards",
  }),
  named("a card names the open issues first, and the newest first", {
    issues: [
      issue(1, 1, "todo", []),
      issue(4, 1, "done", []),
      issue(2, 1, "in_review", []),
      issue(3, 1, "canceled", []),
    ],
  }),
  line("an agent's line shows all its issues and its branch where there is room", {
    room: 300,
    gap: 8,
    issues: [60, 60],
    more: 20,
    branch: 120,
  }),
  line("as many issues as leave room for the number of the others, and no branch in what is left", {
    room: 250,
    gap: 8,
    issues: [60, 60, 60, 60],
    more: 20,
    branch: 120,
  }),
  line("a branch is cut where a piece of it can still be read", {
    room: 226,
    gap: 8,
    issues: [60, 60],
    more: 20,
    branch: 120,
  }),
  line("a short branch is there whole", { room: 100, gap: 8, issues: [60], more: 20, branch: 30 }),
  opens("a card of a running session opens its terminal", {
    scenario: "focus",
    kind: "session",
    session: sessionRef(32),
  }),
  opens("a card of an issue without a running session opens Issues", {
    scenario: "focus",
    kind: "issue",
    session: null,
  }),
  opens("a question without a session opens nothing", { scenario: "focus", kind: "attention", session: null }),
  artifact("a file under artifacts opens in the panel", { ref: "./artifacts/reports/summary.md" }),
  artifact("a link is not such a file", { ref: "https://github.com/acme/vibest/pull/1" }),
  artifact("another path is not either", { ref: "README.md" }),
  file("an artifact is read on the machine of its project and named after the project", {
    folder: {
      directory: "/store/prj_1",
      preferences: "/store/preferences.md",
      notes: "/store/prj_1/notes.md",
      memory: "/store/prj_1/memory",
      artifacts: "/store/prj_1/artifacts",
    },
    rel: "reports/summary.md",
    machine: "mini-hc",
    label: "vibest",
  }),
  note("a machine that does not answer: its state and why", { environments: [mini], name: "mac-mini" }),
  note("a machine that needs a login: the command to run", { environments: [mini, vps], name: "vps" }),
  offline("only the machines of the project are named", {
    scenario: "machines",
    project: VIBEST,
    environments: [mini, vps, devbox],
  }),
]
