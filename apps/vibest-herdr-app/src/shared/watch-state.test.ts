import { describe, expect, it } from "vitest"

import { LOCAL, type VibestState } from "./vibest-model.ts"
import { applyFrame, emptyState, type WatchFrame } from "./watch-state.ts"

const wire = (text: string): WatchFrame => JSON.parse(text)

const step = (state: VibestState, frame: WatchFrame): VibestState => applyFrame(state, frame, 0)

const PROJECT = `{"id":"p1","directory":"/r","activity":"working","repositories":[]}`

const SESSION = (status: string) =>
  `{"id":"s1","name":"entry","agent":"general","harness":"pi","status":"${status}","projectId":"p1",` +
  `"terminal":{"runtime":"hc","target":{"address":"t1r","socket":"/s"}},"git":{"branch":"main"},"lastActive":5,"parentId":null}`

describe("applyFrame", () => {
  const snap = step(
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

    expect(step(snap, wire(`{"result":[{"_tag":"Session","session":${multi}}]}`)).sessions[0]?.branch).toBe(
      "fix/a, main",
    )
  })

  it("prefixes a remote session's terminal with its machine, and drops other runtimes", () => {
    const remote = SESSION("idle").replace('"parentId":null', '"parentId":null,"machine":"mac-mini"')
    const rex = SESSION("idle").replace('"runtime":"hc"', '"runtime":"rex"')

    const state = step(
      snap,
      wire(`{"result":[{"_tag":"Session","session":${remote}},{"_tag":"Session","session":${rex}}]}`),
    )

    expect(state.sessions.map((s) => [s.machine, s.terminal])).toEqual([
      [LOCAL, null],
      ["mac-mini", "mac-mini/t1r"],
    ])
  })

  it("upserts sessions and drops ended ones by id and machine", () => {
    const blocked = step(snap, wire(`{"result":[{"_tag":"Session","session":${SESSION("blocked")}}]}`))

    expect(blocked.sessions.map((s) => s.status)).toEqual(["blocked"])

    const ended = step(blocked, wire(`{"result":[{"_tag":"SessionEnded","id":"s1","projectId":"p1"}]}`))

    expect(ended.sessions).toEqual([])
  })

  it("keeps a project in place when it updates", () => {
    const two = step(snap, wire(`{"result":[{"_tag":"Project","project":${PROJECT.replace("p1", "p2")}}]}`))

    const updated = step(two, wire(`{"result":[{"_tag":"Project","project":${PROJECT.replace("working", "done")}}]}`))

    expect(updated.projects.map((p) => [p.id, p.activity])).toEqual([
      ["p1", "done"],
      ["p2", "working"],
    ])
  })

  it("drops a removed project and its sessions, not a session that shares its id", () => {
    const removed = step(snap, wire(`{"result":[{"_tag":"ProjectRemoved","id":"p1"}]}`))

    expect(removed.projects).toEqual([])
    expect(removed.sessions).toEqual([])
  })

  it("drops only the named machine's project when a removal carries a machine", () => {
    const remote = PROJECT.replace('"repositories":[]', '"repositories":[],"machine":"m1"')
    const both = step(snap, wire(`{"result":[{"_tag":"Project","project":${remote}}]}`))
    const removed = step(both, wire(`{"result":[{"_tag":"ProjectRemoved","id":"p1","machine":"m1"}]}`))

    expect(removed.projects.map((p) => p.machine)).toEqual([LOCAL])
    expect(removed.sessions).toHaveLength(1)
  })

  it("tracks machines and reports errors in the note", () => {
    const up = step(snap, wire(`{"result":[{"_tag":"Machine","machine":{"name":"mini","state":"connected"}}]}`))

    expect(up.machines).toEqual([{ name: "mini", state: "connected", reason: "" }])
    expect(step(up, wire(`{"result":[{"_tag":"MachineRemoved","name":"mini"}]}`)).machines).toEqual([])
    expect(step(up, wire(`{"error":{"_tag":"Forbidden"}}`)).note).toContain("Forbidden")
  })
})
