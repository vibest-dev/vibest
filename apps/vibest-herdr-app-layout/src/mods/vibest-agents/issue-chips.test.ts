import { issueOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { type IssueLinks, issueResults } from "@vibest/state/issues"
import type { VibestIssue } from "@vibest/state/project-focus"
import { sessionKey } from "@vibest/state/vibest-model"
import { expect, it } from "vitest"

import { namedChips, startsOnPress } from "./issue-chips.ts"

const names = (issue: VibestIssue, links: Partial<IssueLinks>) =>
  issueResults(
    [issue],
    { live: new Map(), past: new Map(), headings: new Map(), ...links },
    { query: "", statuses: new Set(), flipped: new Set(), view: "list" },
  ).groups.flatMap((group) => group.rows.flatMap((row) => namedChips(row).map((chip) => chip.controlName)))

it("names a chip with its issue, and a past session with what to do about it", () => {
  const stopped = sessionOf({ sessionId: "ses_a", title: "Reviewer", state: "stopped" }).session
  const untitled = sessionOf({ sessionId: "ses_b", title: "ses_b" })

  const issue = issueOf(1, "in_review", {
    sessions: [stopped, untitled.session],
    artifacts: ["https://github.com/vibest-dev/vibest/pull/123", "artifacts/docs/report.md"],
  })

  expect(
    names(issue, {
      live: new Map([[sessionKey(untitled.session), untitled]]),
      past: new Map([[sessionKey(stopped), stopped]]),
    }),
  ).toEqual([
    "Open pull request #123 for I-1",
    "Open artifact docs/report.md for I-1",
    "Session details Reviewer for I-1. This session is stopped. Send it a message with vibest send to resume it.",
    "Open session Untitled session for I-1",
  ])
})

it("numbers two sessions of an issue with the same title", () => {
  const sessions = ["ses_a", "ses_b"].map((sessionId) => sessionOf({ sessionId, title: "Shop" }))
  const issue = issueOf(42, "todo", { sessions: sessions.map((each) => each.session) })

  expect(names(issue, { live: new Map(sessions.map((each) => [sessionKey(each.session), each])) })).toEqual([
    "Open session Shop for I-42 (1)",
    "Open session Shop for I-42 (2)",
  ])
})

it("starts an agent on a press only for an open issue with none, on a computer that is here", () => {
  const rowOf = (issue: VibestIssue) =>
    issueResults(
      [issue],
      { live: new Map(), past: new Map(), headings: new Map() },
      { query: "", statuses: new Set(), flipped: new Set(["done"]), view: "list" },
    ).groups.flatMap((group) => group.rows)[0]!

  const agent = sessionOf({ sessionId: "ses_a", title: "Shop" }).session

  expect(startsOnPress(rowOf(issueOf(1, "todo", {})), false)).toBe(true)
  expect(startsOnPress(rowOf(issueOf(1, "todo", {})), true)).toBe(false)
  expect(startsOnPress(rowOf(issueOf(1, "done", {})), false)).toBe(false)
  expect(startsOnPress(rowOf(issueOf(1, "todo", { sessions: [agent] })), false)).toBe(false)
})
