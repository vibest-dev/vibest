import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"

import { ProjectArchiveRefused } from "../src/project.ts"

const encode = Schema.encodeSync(ProjectArchiveRefused)
const decode = Schema.decodeUnknownSync(ProjectArchiveRefused)

describe("ProjectArchiveRefused", () => {
  it("reads a refusal that names its live sessions, the session whose archive failed, or no reason", () => {
    const live = decode(
      encode(
        new ProjectArchiveRefused({
          message: "refused",
          reason: { type: "live_sessions", sessionIds: ["ses_0000000000000000000000Live"] },
        }),
      ),
    )

    assert.deepStrictEqual(live.reason, { type: "live_sessions", sessionIds: ["ses_0000000000000000000000Live"] })

    const failed = decode(
      encode(
        new ProjectArchiveRefused({
          message: "refused",
          reason: { type: "session_archive_failed", sessionId: "other/ses_0000000000000000000000Held" },
        }),
      ),
    )

    assert.deepStrictEqual(failed.reason, {
      type: "session_archive_failed",
      sessionId: "other/ses_0000000000000000000000Held",
    })

    const full = encode(
      new ProjectArchiveRefused({
        message: "refused",
        reason: { type: "live_sessions", sessionIds: ["ses_0000000000000000000000Live"] },
      }),
    )

    const { reason: dropped, ...older } = full

    assert.deepStrictEqual(dropped, { type: "live_sessions", sessionIds: ["ses_0000000000000000000000Live"] })

    const decoded = decode(older)

    assert.strictEqual(decoded.reason, undefined)
    assert.strictEqual(decoded.message, "refused")
  })
})
