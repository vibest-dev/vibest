import { describe, expect, it } from "vitest"

import { LOCAL, type WatchedState } from "./vibest-model.ts"
import {
  applyFrame,
  emptyState,
  firstDelivery,
  harnessListsOf,
  issuesOf,
  kindsOf,
  published,
  repliesOf,
  RECENT_REPLIES,
  viewOf,
  type WatchFrame,
} from "./watch-state.ts"

const wire = (text: string): WatchFrame => JSON.parse(text)

const result = (...events: string[]): WatchFrame => wire(`{"result":[${events.join(",")}]}`)

const envelope = (machine?: string) =>
  `"eventId":"evt_1","createdAt":1${machine === undefined ? "" : `,"machine":"${machine}"`}`

const event = (type: string, data: string, machine?: string) => `{"type":"${type}",${envelope(machine)},"data":${data}}`

const PROJECT = `{"projectId":"p1","directory":"/r","status":"working","repositories":[],"openAttentionCount":0}`

const SESSION = (status: string) =>
  `{"sessionId":"s1","title":"entry","agent":"general","harness":"pi","status":"${status}","projectId":"p1",` +
  `"terminal":{"runtime":"hc","target":{"address":"t1r","socket":"/s"}},"git":{"branch":"main"},"lastActiveAt":5,"parentSessionId":null}`

const HARNESS = (type: string) =>
  `{"harnessId":"pi","binary":"pi","status":{"type":"${type}","message":"raw"},"listing":{"type":"pending"}}`

const connected = (
  data: { projects?: string; sessions?: string; machines?: string; harnesses?: string },
  machine?: string,
) =>
  event(
    "server.connected",
    `{"projects":[${data.projects ?? ""}],"sessions":[${data.sessions ?? ""}],"machines":[${data.machines ?? ""}],"harnesses":[${data.harnesses ?? ""}]}`,
    machine,
  )

const step = (state: WatchedState, frame: WatchFrame): WatchedState => applyFrame(state, frame)

describe("applyFrame", () => {
  const snap = step(
    emptyState("Connecting…"),
    result(connected({ projects: PROJECT, sessions: SESSION("working"), harnesses: HARNESS("missing") })),
  )

  it("replaces the state with the local server.connected and clears the note", () => {
    expect(snap.note).toBe("")
    expect(snap.projects[0]).toMatchObject({ id: "p1", machine: LOCAL, directory: "/r", openAttention: 0 })
    expect(snap.sessions[0]).toMatchObject({ terminal: "t1r", branch: "main", machine: LOCAL })
    expect(snap.harnesses).toEqual([{ machine: LOCAL, harnesses: [{ id: "pi", availability: "missing" }] }])
  })

  it("replaces only that machine's projects, sessions and harnesses on a machine's server.connected", () => {
    const remote = PROJECT.replace('"openAttentionCount":0', '"openAttentionCount":0,"machine":"mini"')
    const remoteSession = SESSION("idle").replace('"parentSessionId":null', '"parentSessionId":null,"machine":"mini"')

    const first = step(
      snap,
      result(connected({ projects: remote, sessions: remoteSession, harnesses: HARNESS("available") }, "mini")),
    )

    const again = step(first, result(connected({}, "mini")))

    expect(first.projects.map((p) => p.machine)).toEqual([LOCAL, "mini"])
    expect(first.sessions.map((s) => [s.machine, s.terminal])).toEqual([
      [LOCAL, "t1r"],
      ["mini", "mini/t1r"],
    ])
    expect(again.projects.map((p) => p.machine)).toEqual([LOCAL])
    expect(again.sessions.map((s) => s.machine)).toEqual([LOCAL])
    expect(again.harnesses.map((list) => list.machine)).toEqual([LOCAL, "mini"])
    expect(step(again, result(connected({}))).harnesses.map((list) => list.machine)).toEqual([LOCAL])
  })

  it("keeps only the checked-out branches of a multi-repository session", () => {
    const multi = SESSION("idle").replace('"branch":"main"', '"branch":"web=fix/a\\napi=\\nweb2=main"')

    expect(step(snap, result(event("session.updated", `{"session":${multi}}`))).sessions[0]?.branch).toBe("fix/a, main")
  })

  it("upserts sessions and drops removed ones by id and machine", () => {
    const blocked = step(snap, result(event("session.updated", `{"session":${SESSION("blocked")}}`)))

    expect(blocked.sessions.map((s) => s.status)).toEqual(["blocked"])
    expect(
      step(blocked, result(event("session.removed", '{"sessionId":"s1","projectId":"p1"}', "mini"))).sessions,
    ).toHaveLength(1)
    expect(step(blocked, result(event("session.removed", '{"sessionId":"s1","projectId":"p1"}'))).sessions).toEqual([])
  })

  it("keeps a project in place when it updates, and drops a removed one with its sessions", () => {
    const two = step(snap, result(event("project.updated", `{"project":${PROJECT.replace("p1", "p2")}}`)))
    const updated = step(two, result(event("project.updated", `{"project":${PROJECT.replace("working", "done")}}`)))

    expect(updated.projects.map((p) => [p.id, p.activity])).toEqual([
      ["p1", "done"],
      ["p2", "working"],
    ])

    const removed = step(snap, result(event("project.removed", '{"projectId":"p1"}')))

    expect(removed.projects).toEqual([])
    expect(removed.sessions).toEqual([])
  })

  it("tracks machines, drops a removed machine's rows, and says it is reconnecting when the stream ends with an error", () => {
    const up = step(
      snap,
      result(event("machine.updated", '{"machine":{"name":"mini","status":"connected","kind":"mac-mini"}}')),
    )

    expect(up.machines).toEqual([{ name: "mini", state: "connected", why: "", kind: "mac-mini" }])
    expect(kindsOf({ ...up, machineKind: "laptop" })).toEqual({ [LOCAL]: "laptop", mini: "mac-mini" })

    const removed = step(
      up,
      result(
        `{"type":"machine.removed",${envelope()},"durable":{"aggregateId":"mini","seq":1,"version":1},"data":{"name":"mini"}}`,
      ),
    )

    expect(removed.machines).toEqual([])
    expect(step(up, wire(`{"error":{"_tag":"EventDeliveryFailed"}}`)).note).toBe("Reconnecting to vibest…")
  })

  it("forgets a machine's harness list when it disconnects, not when it only reports again", () => {
    const MINI = (state: string) => result(event("machine.updated", `{"machine":{"name":"mini","status":"${state}"}}`))
    const up = step(step(snap, MINI("connected")), result(connected({ harnesses: HARNESS("available") }, "mini")))

    expect(step(up, MINI("connected")).harnesses).toHaveLength(2)
    expect(step(up, MINI("unreachable")).harnesses).toHaveLength(1)
    expect(
      step(up, result(event("harness.updated", `{"harness":${HARNESS("missing")}}`, "mini"))).harnesses[1],
    ).toEqual({
      machine: "mini",
      harnesses: [{ id: "pi", availability: "missing" }],
    })
  })

  it("keeps the latest of each issue and the recent turn replies, ignoring facts it does not fold", () => {
    const ISSUE = (title: string) =>
      `{"issue":{"issueId":"iss_1","projectId":"p1","number":1,"title":"${title}","status":"todo","sessions":[],"artifacts":[],"createdAt":1,"updatedAt":2}}`

    const ended = (id: string, reply: string) =>
      `{"type":"session.execution.succeeded","eventId":"${id}","createdAt":3,"durable":{"aggregateId":"s1","seq":1,"version":1},"data":{"sessionId":"s1","executionId":1,"reply":"${reply}"}}`

    const state = step(
      snap,
      result(
        event("issue.updated", ISSUE("one")),
        event("issue.updated", ISSUE("two")),
        ended("evt_a", "Done."),
        `{"type":"session.renamed",${envelope()},"durable":{"aggregateId":"s1","seq":2,"version":1},"data":{"sessionId":"s1","title":"x"}}`,
      ),
    )

    expect(state.issues.map((issue) => issue.title)).toEqual(["two"])
    expect(state.replies).toEqual([{ sessionId: "s1", reply: { id: "evt_a", created: 3, reply: "Done." } }])
    expect(state.sessions).toEqual(snap.sessions)

    const many = Array.from({ length: RECENT_REPLIES + 5 }, (_, i) => ended(`evt_${i}`, "r"))

    expect(step(state, result(...many)).replies).toHaveLength(RECENT_REPLIES)
  })

  it("publishes harness lists, issues and replies apart from the view, and reads back what it published", () => {
    const before = published(snap)

    const renamed = published(
      step(snap, result(event("project.updated", `{"project":${PROJECT.replace("/r", "/q")}}`))),
    )

    expect(renamed.harnesses).toBe(before.harnesses)
    expect(renamed.view).not.toBe(before.view)

    const { view, harnesses, issues, replies } = before

    expect({
      ...viewOf(view, "x"),
      harnesses: harnessListsOf(harnesses),
      issues: issuesOf(issues),
      replies: repliesOf(replies),
    }).toEqual(snap)
    expect(viewOf("", "Connecting…")).toMatchObject({ projects: [], note: "Connecting…" })
    expect(harnessListsOf("")).toEqual([])
  })

  it("knows the first server.connected of a connection from every later change", () => {
    const connecting = emptyState("Connecting…")

    expect(firstDelivery(connecting, snap)).toBe(true)
    expect(firstDelivery(snap, snap)).toBe(false)
    expect(firstDelivery(connecting, connecting)).toBe(false)
    expect(firstDelivery(snap, { ...snap, note: "Reconnecting to vibest…" })).toBe(false)
  })
})
