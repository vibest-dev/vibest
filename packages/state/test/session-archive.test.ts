import { describe, expect, it } from "vitest"

import { sessionOf } from "../fakes/vibest-mock.ts"
import { archiveNote, archivePrompt, hasOwnWorktree } from "../src/session-archive.ts"

describe("archiving a session", () => {
  it("says what happens to its worktree and the agents it started", () => {
    const session = sessionOf({ title: "Fix", directory: "/w/1" })
    const prompt = archivePrompt(session, hasOwnWorktree(session, "/repo", true), true, [sessionOf({ title: "Look" })])

    expect(prompt.title).toBe("Archive Fix?")
    expect(prompt.detail).toContain("branch is kept")
    expect(prompt.detail).toContain("saves unsaved files")
    expect(prompt.detail).toContain("1 agent it started keeps running: Look.")
  })

  it("warns when the answer says something is still there", () => {
    const answer = { pane: "closed", processes: "exited", worktree: "kept", path: "/w/1" }

    expect(archiveNote(answer, true)).toEqual({ warning: false, detail: "Its worktree was kept: /w/1." })
    expect(archiveNote({ ...answer, processes: "alive" }, true).warning).toBe(true)
  })
})
