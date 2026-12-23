import { type IssueChip, type IssueFilter, issueResults, type IssueTarget, type PastSession } from "../../src/issues.ts"
import type { VibestIssue, VibestIssueStatus } from "../../src/project-focus.ts"
import { sessionKey } from "../../src/vibest-model.ts"
import { issue, LOCAL } from "../scenarios.ts"
import { answers } from "./case.ts"
import { type Scenario, sessionRef, watched } from "./scenario.ts"

interface Input {
  readonly scenario: Scenario
  readonly issues: readonly VibestIssue[]
  readonly past: Readonly<Record<string, PastSession | null>>
  readonly headings: Readonly<Record<string, string>>
  readonly view: IssueFilter["view"]
  readonly query: string
  readonly statuses: readonly VibestIssueStatus[]
  readonly flipped: readonly string[]
}

const targetOut = (target: IssueTarget | undefined) =>
  target?.type === "session"
    ? { type: target.type, session: target.session && sessionKey(target.session.session) }
    : (target ?? null)

const chipOut = ({ name, label, target, note }: IssueChip) => ({
  name,
  label,
  target: targetOut(target),
  note: note ?? null,
})

const results = answers("issueResults", (i: Input) => {
  const { groups, hits } = issueResults(
    i.issues,
    {
      live: new Map(watched(i.scenario).sessions.map((each) => [sessionKey(each.session), each])),
      past: new Map(Object.entries(i.past)),
      headings: new Map(Object.entries(i.headings)),
    },
    { view: i.view, query: i.query, statuses: new Set(i.statuses), flipped: new Set(i.flipped) },
  )

  return {
    groups: groups.map((group) => ({
      ...group,
      rows: group.rows.map((row) => ({
        issue: row.issue.number,
        title: row.title,
        subtitle: row.subtitle,
        chips: row.chips.map(chipOut),
        target: targetOut(row.target),
      })),
    })),
    hits: hits.map((hit) => hit.number),
  }
})

const plain: Input = {
  scenario: "focus",
  issues: [],
  past: {},
  headings: {},
  view: "list",
  query: "",
  statuses: [],
  flipped: [],
}

const statuses: readonly VibestIssue[] = [
  issue(1, 12, "done", []),
  issue(2, 12, "backlog", []),
  issue(3, 12, "in_review", []),
  issue(8, 12, "in_progress", []),
  issue(5, 12, "blocked", []),
  issue(6, 12, "todo", []),
  issue(7, 12, "canceled", []),
  issue(4, 12, "in_progress", []),
]

const linked: VibestIssue = {
  ...issue(1, 12, "in_review", [97, 98, 32]),
  title: "Fix the panel",
  artifacts: ["https://github.com/acme/vibest/pull/123/files", "https://example.com/notes", "artifacts/docs/report.md"],
}

const past = {
  [sessionKey(sessionRef(97))]: { title: "Reviewer", state: "stopped" as const },
  [sessionKey(sessionRef(98))]: { title: "Planner", state: "archived" as const },
}

const panels: readonly VibestIssue[] = [
  { ...issue(1, 12, "todo", []), title: "Panel" },
  { ...issue(2, 12, "done", []), title: "Panel by panel", artifacts: ["artifacts/Panel.md"] },
]

export const issues = () => [
  results("the list goes from what waits for the person to what is over, each by number; what is over is folded", {
    ...plain,
    issues: statuses,
  }),
  results("the board keeps an empty column, folded", { ...plain, issues: [issue(2, 12, "todo", [])], view: "board" }),
  results("a folded group that was clicked is open", {
    ...plain,
    issues: [issue(1, 12, "done", []), issue(2, 12, "todo", [])],
    flipped: ["done"],
  }),
  results("a chip for each link; a click on the row opens the file, then the pull request, then the running session", {
    ...plain,
    issues: [linked],
    past,
    headings: { "docs/report.md": "Panel notes" },
  }),
  results("without files the row opens the pull request, also while a session is running", {
    ...plain,
    issues: [{ ...linked, artifacts: linked.artifacts.slice(0, 1) }],
    past,
  }),
  results("without files and pull requests the row opens the running session", {
    ...plain,
    issues: [{ ...linked, artifacts: [] }],
    past,
  }),
  results("an issue whose sessions are over says so under its title", {
    ...plain,
    issues: [{ ...linked, artifacts: [], sessions: [{ environmentId: LOCAL, sessionId: sessionRef(98).sessionId }] }],
    past,
  }),
  results("a search marks every place it matches, in order, and opens what is over", {
    ...plain,
    issues: panels,
    query: "panel",
  }),
  results("the status filter leaves the other groups out", {
    ...plain,
    issues: panels,
    query: "panel",
    statuses: ["done"],
  }),
  results("a group folded during a search does not count", {
    ...plain,
    issues: panels,
    query: "panel",
    flipped: ["done"],
  }),
]
