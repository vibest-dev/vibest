import { describe, expect, it } from "vitest"

import { archiveFailure, archiveOffer } from "../src/archive-failure.ts"

describe("a failed archive", () => {
  it("names the machine whose copy of the project could not be archived", () => {
    expect(archiveFailure("mini")).toBe("Couldn't archive the project on mini")
  })

  it("calls this computer by that name, not by vibest's word for it", () => {
    expect(archiveFailure(null)).toBe("Couldn't archive the project on this computer")
  })
})

describe("which refusal offers to archive live sessions", () => {
  const refused = (type?: string) => ({
    tag: "ProjectArchiveRefused",
    reason: type === undefined ? undefined : { type },
  })

  it("asks only when an unforced refusal names live sessions", () => {
    expect(archiveOffer(false, refused("live_sessions"))).toBe("confirm")
  })

  it("reports a failed session archive, a missing reason, an unrecognised reason, and a forced refusal", () => {
    expect(archiveOffer(false, refused("session_archive_failed"))).toBe("failure")
    expect(archiveOffer(false, refused())).toBe("failure")
    expect(archiveOffer(false, refused("later"))).toBe("failure")
    expect(archiveOffer(true, refused("live_sessions"))).toBe("failure")
    expect(archiveOffer(false, { tag: "ProjectNotFound" })).toBe("failure")
  })
})
