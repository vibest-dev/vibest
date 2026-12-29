import { describe, expect, it } from "vitest"

import { streamFailureMessage, unknownTo, VibestdError } from "./refusal.ts"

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
