import { describe, expect, it } from "vitest"

import { type RefusalBody, refusalFrom, streamFailureMessage, unknownTo, VibestdError } from "./refusal.ts"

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

describe("refusal helpers", () => {
  it("identifies whether local or remote vibestd does not know an endpoint", () => {
    expect(unknownTo(new VibestdError("EndpointNotFound", "Not found", undefined, undefined, undefined, 404))).toBe(
      "here",
    )
    expect(unknownTo(new VibestdError("EnvironmentIncompatible", "Old", undefined, undefined, undefined, 501))).toBe(
      "there",
    )
    expect(unknownTo(new VibestdError("DirectoryNotFound", "Missing", undefined, undefined, undefined, 404))).toBeNull()
    expect(unknownTo(new Error("network"))).toBeNull()
  })

  it("extracts readable failure messages from Effect SSE failure payloads", () => {
    expect(streamFailureMessage(JSON.stringify({ error: { message: "Repository not found" } }))).toBe(
      "Repository not found",
    )
    expect(streamFailureMessage(JSON.stringify([{ defect: "Permission denied" }]))).toBe("Permission denied")
    expect(streamFailureMessage("plain failure\n")).toBe("plain failure")
  })
})
