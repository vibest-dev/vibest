import { describe, expect, it } from "vitest"

import { target } from "./vibest-api.ts"

describe("target", () => {
  it("fills the route's path parameters and leaves out an unset query value", () => {
    expect(target("session.send", { params: { sessionId: "ses 1" } })).toBe("/api/session/ses%201/send")
    expect(target("issue.list", { query: { limit: "500", cursor: undefined } })).toBe("/api/issue?limit=500")
  })
})
