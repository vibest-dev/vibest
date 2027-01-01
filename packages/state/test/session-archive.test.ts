import { describe, expect, it } from "vitest"

import { sessionOf } from "../fakes/vibest-mock.ts"
import { archiveNote, archivePrompt, hasOwnWorktree, worksInFolderOfPerson } from "../src/session-archive.ts"

describe("archiving a session", () => {
  it("says what happens to its worktree and the agents it started", () => {
    const session = sessionOf({ title: "Fix", directory: "/w/1" })
    const prompt = archivePrompt(session, hasOwnWorktree(session, "/repo", true), true, [sessionOf({ title: "Look" })])

    expect(prompt.title).toBe("Archive Fix?")
    expect(prompt.detail).toContain("Its messages and its branch are kept.")
    expect(prompt.detail).toContain("saves unsaved files")
    expect(prompt.detail).toContain("1 agent it started keeps running: Look.")
  })

  it("a folder the person opened a session in is theirs for every session there", () => {
    const byPerson = sessionOf({ sessionId: "ses_0", directory: "/repo-checkout" })
    const beside = sessionOf({ sessionId: "ses_1", directory: "/repo-checkout", parentSessionId: "ses_0" })
    const own = sessionOf({ sessionId: "ses_2", directory: "/w/1", parentSessionId: "ses_0" })

    expect([byPerson, beside, own].map((session) => worksInFolderOfPerson(session, [byPerson, beside, own]))).toEqual([
      true,
      true,
      false,
    ])
  })

  it("calls it an agent only while a terminal or an open turn is there", () => {
    const open = { executionId: 1, outcome: null, summary: "", endedAt: null }

    expect(archivePrompt(sessionOf({}), false, false, []).detail).toContain(
      "The session ends for good and leaves the lists. Its messages are kept.",
    )
    expect(archivePrompt(sessionOf({ execution: open }), false, false, []).detail).toContain(
      "The agent ends for good and leaves the lists. Its messages are kept.",
    )
  })

  it("warns when the answer says something is still there", () => {
    const answer = { pane: "closed", processes: "exited", worktree: "kept", path: "/w/1" }

    expect(archiveNote(answer, true)).toEqual({ warning: false, detail: "Its worktree was kept: /w/1." })
    expect(archiveNote({ ...answer, processes: "alive" }, true).warning).toBe(true)
  })
})
