import { describe, expect, it } from "vitest"

import { type RefusalBody, refusalFrom } from "./refusal.ts"

const tag = "ProjectArchiveRefused"
const live = { type: "live_sessions", sessionIds: ["ses_live"] }
const failed = { type: "session_archive_failed", sessionId: "ses_held" }

const body = (message: string, reason?: RefusalBody["reason"]): RefusalBody => ({ _tag: tag, message, reason })

describe("an archive refusal", () => {
  it("keeps the reason from this machine or from one the call was forwarded to", () => {
    expect(refusalFrom(409, body("live", live)).reason).toEqual(live)
    expect(refusalFrom(409, body("held", failed)).reason).toEqual(failed)
  })

  it("keeps a reason it does not recognise, and has none when the reply names none", () => {
    expect(refusalFrom(409, body("later", { type: "later" })).reason).toEqual({ type: "later" })
    expect(refusalFrom(409, { message: "older" }).reason).toBeUndefined()
    expect(refusalFrom(500, null).message).toBe("vibestd answered 500")
  })
})
