import { ENVIRONMENT_ID_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import { LOCAL, MINI } from "@vibest/state/fakes/vibest-mock"
import { describe, expect, it } from "vitest"

import { requestFor, target } from "./vibest-api.ts"

describe("target", () => {
  it("fills the route's path parameters and leaves out an unset query value", () => {
    expect(target("session.stop", { params: { sessionId: "ses 1" } })).toBe("/api/session/ses%201/stop")
    expect(target("issue.list", { query: { limit: "500", cursor: undefined } })).toBe("/api/issue?limit=500")
  })
})

it("reads one stopped session on its owner without forwarding a project scope", () => {
  expect(requestFor({}, "session.get", { environmentId: MINI, params: { sessionId: "ses_1" } })).toEqual({
    path: "/api/session/ses_1",
    init: { method: "GET", headers: { [ENVIRONMENT_ID_HEADER]: MINI } },
  })
})

it("edits only the chosen issue field as the person in the displayed project and environment", () => {
  for (const payload of [{ title: "Review layout" }, { status: "in_review" }] as const) {
    expect(
      requestFor({}, "issue.update", {
        projectId: "prj_1",
        environmentId: MINI,
        params: { issueId: "iss_1" },
        payload,
      }),
    ).toEqual({
      path: "/api/issue/iss_1",
      init: {
        method: "PATCH",
        headers: { [ENVIRONMENT_ID_HEADER]: MINI, [PROJECT_HEADER]: "prj_1", "content-type": "application/json" },
        body: JSON.stringify(payload),
      },
    })
  }
})

it("routes what the panes do to a session on its owner", () => {
  const params = { sessionId: "ses_1" }

  for (const kind of ["permission", "form"] as const)
    expect(target(`experimental.session.${kind}.list`, { params })).toBe(`/api/experimental/session/ses_1/${kind}`)

  for (const id of ["session.send", "session.handoff", "session.archive"] as const) {
    expect(target(id, { params })).toBe(`/api/session/ses_1/${id.slice("session.".length)}`)
  }

  expect(target("harness.models", { params: { harness: "pi" } })).toBe("/api/harness/pi/model")
})

it("answers the exact request on the session's environment", () => {
  const sessionId = "ses_1"
  const environmentId = MINI
  const headers = { [ENVIRONMENT_ID_HEADER]: MINI, "content-type": "application/json" }
  const params = { sessionId, formId: "r1" }
  const payload = { answer: { q: ["a", "b"] } }
  const reject = { decision: "reject", message: "Use the index" } as const
  expect(
    requestFor({}, "experimental.session.permission.reply", {
      environmentId,
      params: { sessionId, requestId: "r2" },
      payload: reject,
    }),
  ).toEqual({
    path: "/api/experimental/session/ses_1/permission/r2/reply",
    init: { method: "POST", headers, body: JSON.stringify(reject) },
  })
  expect(requestFor({}, "experimental.session.form.reply", { environmentId, params, payload })).toEqual({
    path: "/api/experimental/session/ses_1/form/r1/reply",
    init: { method: "POST", headers, body: JSON.stringify(payload) },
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

it("reads the roles of the machine a session starts on and sends the picked one with the launch", () => {
  expect(requestFor({}, "agent.list", { environmentId: MINI })).toEqual({
    path: "/api/agent",
    init: { method: "GET", headers: { [ENVIRONMENT_ID_HEADER]: MINI } },
  })
  const payload = { harness: "pi", agent: "planner", runtime: "hc", focus: false, harnessSession: "new" } as const
  const { init } = requestFor({}, "session.launch", { projectId: "prj_1", environmentId: MINI, payload })
  expect(JSON.parse(init.body ?? "")).toEqual(payload)
})

it("uses the selected owner for the same bare session id, and no target for the local inventory", () => {
  for (const environmentId of [LOCAL, MINI]) {
    const { path, init } = requestFor({}, "session.stop", {
      environmentId,
      params: { sessionId: "ses_1" },
    })

    expect(path).toBe("/api/session/ses_1/stop")
    expect(init.headers?.[ENVIRONMENT_ID_HEADER]).toBe(environmentId)
  }

  expect(requestFor({}, "environment.list")).toEqual({ path: "/api/environment", init: { method: "GET", headers: {} } })
})

it("targets folder listing, project suggestions, project add, and clone to the chosen computer", () => {
  expect(requestFor({}, "fs.directory.list", { environmentId: MINI })).toEqual({
    path: "/api/fs/directory",
    init: { method: "GET", headers: { [ENVIRONMENT_ID_HEADER]: MINI } },
  })
  expect(requestFor({}, "fs.directory.list", { environmentId: MINI, query: { directory: "/srv/code" } })).toEqual({
    path: "/api/fs/directory?directory=%2Fsrv%2Fcode",
    init: { method: "GET", headers: { [ENVIRONMENT_ID_HEADER]: MINI } },
  })
  expect(requestFor({}, "project.suggestion.list", { environmentId: MINI })).toEqual({
    path: "/api/project/suggestion",
    init: { method: "GET", headers: { [ENVIRONMENT_ID_HEADER]: MINI } },
  })
  expect(
    requestFor({}, "project.clone", {
      environmentId: MINI,
      payload: { url: "https://github.com/org/repo.git", directory: "/srv/code/repo" },
    }),
  ).toEqual({
    path: "/api/project/clone",
    init: {
      method: "POST",
      headers: { [ENVIRONMENT_ID_HEADER]: MINI, "content-type": "application/json" },
      body: JSON.stringify({ url: "https://github.com/org/repo.git", directory: "/srv/code/repo" }),
    },
  })
})
