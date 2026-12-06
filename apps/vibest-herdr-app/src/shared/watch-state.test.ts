import { describe, expect, it } from "vitest"

import { LOCAL } from "./vibest-model.ts"
import {
  applyFrame,
  emptyState,
  machineView,
  pruneMachineViews,
  type WatchEvent,
  type WatchFrame,
  withMachines,
} from "./watch-state.ts"

const wire = (text: string): WatchFrame => JSON.parse(text)

const PROJECT = `{"id":"p1","directory":"/r","activity":"working","repositories":[]}`

const SESSION = (status: string) =>
  `{"id":"s1","name":"entry","agent":"general","harness":"pi","status":"${status}","projectId":"p1",` +
  `"terminal":{"runtime":"hc","target":{"address":"t1r","socket":"/s"}},"git":{"branch":"main"},"lastActive":5,"parentId":null}`

describe("applyFrame", () => {
  const snap = applyFrame(
    emptyState("Connecting…"),
    wire(`{"result":[{"_tag":"Snapshot","projects":[${PROJECT}],"sessions":[${SESSION("working")}],"machines":[]}]}`),
  )

  it("replaces the state with a snapshot and clears the note", () => {
    expect(snap.note).toBe("")
    expect(snap.projects[0]).toMatchObject({ id: "p1", machine: LOCAL, directory: "/r" })
    expect(snap.sessions[0]).toMatchObject({ terminal: "t1r", branch: "main", machine: LOCAL })
  })

  it("keeps only the checked-out branches of a multi-repository session", () => {
    const multi = SESSION("idle").replace('"branch":"main"', '"branch":"web=fix/a\\napi=\\nweb2=main"')

    expect(applyFrame(snap, wire(`{"result":[{"_tag":"Session","session":${multi}}]}`)).sessions[0]?.branch).toBe(
      "fix/a, main",
    )
  })

  it("prefixes a remote session's terminal with its machine, and drops other runtimes", () => {
    const remote = SESSION("idle").replace('"parentId":null', '"parentId":null,"machine":"mac-mini"')
    const rex = SESSION("idle").replace('"runtime":"hc"', '"runtime":"rex"')

    const state = applyFrame(
      snap,
      wire(`{"result":[{"_tag":"Session","session":${remote}},{"_tag":"Session","session":${rex}}]}`),
    )

    expect(state.sessions.map((s) => [s.machine, s.terminal])).toEqual([
      [LOCAL, null],
      ["mac-mini", "mac-mini/t1r"],
    ])
  })

  it("upserts sessions and drops ended ones by id and machine", () => {
    const blocked = applyFrame(snap, wire(`{"result":[{"_tag":"Session","session":${SESSION("blocked")}}]}`))

    expect(blocked.sessions.map((s) => s.status)).toEqual(["blocked"])

    const ended = applyFrame(blocked, wire(`{"result":[{"_tag":"SessionEnded","id":"s1","projectId":"p1"}]}`))

    expect(ended.sessions).toEqual([])
  })

  it("keeps a project in place when it updates", () => {
    const two = applyFrame(snap, wire(`{"result":[{"_tag":"Project","project":${PROJECT.replace("p1", "p2")}}]}`))

    const updated = applyFrame(
      two,
      wire(`{"result":[{"_tag":"Project","project":${PROJECT.replace("working", "done")}}]}`),
    )

    expect(updated.projects.map((p) => [p.id, p.activity])).toEqual([
      ["p1", "done"],
      ["p2", "working"],
    ])
  })

  it("drops a removed project and its sessions, not a session that shares its id", () => {
    const removed = applyFrame(snap, wire(`{"result":[{"_tag":"ProjectRemoved","id":"p1"}]}`))

    expect(removed.projects).toEqual([])
    expect(removed.sessions).toEqual([])
  })

  it("tracks machines and reports errors in the note", () => {
    const up = applyFrame(snap, wire(`{"result":[{"_tag":"Machine","machine":{"name":"mini","state":"connected"}}]}`))

    expect(up.machines).toEqual([{ name: "mini", state: "connected", reason: "" }])
    expect(applyFrame(up, wire(`{"result":[{"_tag":"MachineRemoved","name":"mini"}]}`)).machines).toEqual([])
    expect(applyFrame(up, wire(`{"error":{"_tag":"Forbidden"}}`)).note).toContain("Forbidden")
  })
})

describe("machineView", () => {
  const event: WatchEvent = JSON.parse(
    `{"_tag":"Snapshot","machines":[],"projects":[${PROJECT},${PROJECT.replace("{", '{"machine":"other",')}],` +
      `"sessions":[${SESSION("idle")},${SESSION("idle").replace("{", '{"machine":"other",')}]}`,
  )

  const view = machineView(event, "mac-mini")

  it("keeps what the machine itself has, under its herdr name, with terminals addressed there", () => {
    expect(view.projects.map((p) => [p.id, p.machine])).toEqual([["p1", "mac-mini"]])
    expect(view.sessions.map((s) => [s.machine, s.terminal])).toEqual([["mac-mini", "mac-mini/t1r"]])
  })

  it("joins this machine's own state with each other machine's, and reports the ones that could not be read", () => {
    const local = applyFrame(emptyState(""), wire(`{"result":[${JSON.stringify(event)}]}`))
    const all = withMachines(local, { "mac-mini": view, old: { projects: [], sessions: [], reason: "too old" } })

    expect(all.projects.map((p) => p.machine)).toEqual([LOCAL, "mac-mini"])
    expect(all.sessions.map((s) => s.machine)).toEqual([LOCAL, "mac-mini"])
    expect(all.machines).toEqual([
      { name: "mac-mini", state: "connected", reason: "" },
      { name: "old", state: "unreachable", reason: "too old" },
    ])
  })

  it("drops stale empty views for unavailable or removed machines while keeping known projects", () => {
    const pruned = pruneMachineViews(
      {
        "work.home": { projects: [], sessions: [], reason: "ssh: Operation timed out" },
        "mac-mini": { ...view, reason: "offline" },
        gone: { projects: [], sessions: [], reason: "old" },
      },
      [
        { name: null, layout: "ok" },
        { name: "work.home", layout: "unavailable" },
        { name: "mac-mini", layout: "unavailable" },
      ],
    )

    expect(Object.keys(pruned)).toEqual(["mac-mini"])
  })
})
