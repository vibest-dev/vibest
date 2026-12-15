import { ENVIRONMENT_ID_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import { describe, expect, it } from "vitest"

import { requestFor, target } from "./vibest-api.ts"
import { LOCAL, MINI } from "./vibest-mock.ts"

describe("target", () => {
  it("fills the route's path parameters and leaves out an unset query value", () => {
    expect(target("session.send", { params: { sessionId: "ses 1" } })).toBe("/api/session/ses%201/send")
    expect(target("issue.list", { query: { limit: "500", cursor: undefined } })).toBe("/api/issue?limit=500")
  })
})

it("routes a root launch by project and environment and keeps the owner out of its payload", () => {
  const payload = { harness: "pi", runtime: "hc", focus: false, harnessSession: "new" } as const
  expect(requestFor({}, "session.launch", { projectId: "prj_1", environmentId: MINI, payload })).toEqual({
    path: "/api/session/launch",
    init: {
      method: "POST",
      headers: { [ENVIRONMENT_ID_HEADER]: MINI, [PROJECT_HEADER]: "prj_1", "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
  })
})

it("uses the selected owner for the same bare session id, and no target for the local inventory", () => {
  for (const environmentId of [LOCAL, MINI]) {
    const { path, init } = requestFor({}, "session.send", {
      environmentId,
      params: { sessionId: "ses_1" },
      payload: { text: "hello" },
    })

    expect(path).toBe("/api/session/ses_1/send")
    expect(init.headers?.[ENVIRONMENT_ID_HEADER]).toBe(environmentId)
  }

  expect(requestFor({}, "environment.list")).toEqual({ path: "/api/environment", init: { method: "GET", headers: {} } })
})
