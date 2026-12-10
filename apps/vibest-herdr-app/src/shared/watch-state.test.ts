import { describe, expect, it } from "vitest"

import { harnessesListed, listingHarnesses } from "./harness-list.ts"
import { LOCAL, type WatchedState } from "./vibest-model.ts"
import {
  applyFrame,
  emptyState,
  firstDelivery,
  harnessListsOf,
  published,
  viewOf,
  type WatchFrame,
} from "./watch-state.ts"

const wire = (text: string): WatchFrame => JSON.parse(text)

const step = (state: WatchedState, frame: WatchFrame): WatchedState => applyFrame(state, frame, 0)

const PROJECT = `{"projectId":"p1","directory":"/r","archivedAt":null,"repositories":[]}`

const SESSION = (machine = "") =>
  `{"sessionId":"s1","title":"entry","agent":"general","harness":"pi","projectId":"p1","to":[],` +
  `"terminal":{"runtime":"hc","target":{"address":"t1r","socket":"/s"}},"activeAt":5,"parentSessionId":null${machine}}`

const STATUS = (status: string, branch = "main") =>
  `{"type":"session.status","status":{"sessionId":"s1","status":"${status}","finishedTurns":null,"git":{"type":"known","branch":"${branch}","pushed":true,"saved":true,"why":""}}}`

describe("applyFrame", () => {
  const snap = step(
    emptyState("Connecting…"),
    wire(
      `{"result":[{"type":"snapshot","projects":[${PROJECT}],"sessions":[${SESSION()}],"statuses":[${JSON.stringify(JSON.parse(STATUS("working")).status)}],"machines":[]}]}`,
    ),
  )

  it("replaces the state with a snapshot and clears the note", () => {
    expect(snap.note).toBe("")
    expect(snap.projects[0]).toMatchObject({ id: "p1", machine: LOCAL, directory: "/r" })
    expect(snap.sessions[0]).toMatchObject({ terminal: "t1r", branch: "main", machine: LOCAL, status: "working" })
  })

  it("keeps only the checked-out branches of a multi-repository session", () => {
    expect(step(snap, wire(`{"result":[${STATUS("idle", "web=fix/a\\napi=\\nweb2=main")}]}`)).sessions[0]?.branch).toBe(
      "fix/a, main",
    )
  })

  it("prefixes a remote session's terminal with its machine, and drops other runtimes", () => {
    const remote = SESSION(',"machine":"mac-mini"')
    const rex = SESSION().replace('"runtime":"hc"', '"runtime":"rex"')

    const state = step(
      snap,
      wire(`{"result":[{"type":"session.updated","session":${remote}},{"type":"session.updated","session":${rex}}]}`),
    )

    expect(state.sessions.map((s) => [s.machine, s.terminal])).toEqual([
      [LOCAL, null],
      ["mac-mini", "mac-mini/t1r"],
    ])
  })

  it("keeps the observed status across an update, applies a status event and drops removed sessions by id and machine", () => {
    const updated = step(snap, wire(`{"result":[{"type":"session.updated","session":${SESSION()}}]}`))

    expect(updated.sessions.map((s) => s.status)).toEqual(["working"])

    const blocked = step(updated, wire(`{"result":[${STATUS("blocked")}]}`))

    expect(blocked.sessions.map((s) => s.status)).toEqual(["blocked"])

    const ended = step(blocked, wire(`{"result":[{"type":"session.removed","sessionId":"s1","projectId":"p1"}]}`))

    expect(ended.sessions).toEqual([])
  })

  it("keeps a project in place when it updates", () => {
    const two = step(snap, wire(`{"result":[{"type":"project.updated","project":${PROJECT.replace("p1", "p2")}}]}`))

    const updated = step(
      two,
      wire(`{"result":[{"type":"project.updated","project":${PROJECT.replace('"/r"', '"/moved"')}}]}`),
    )

    expect(updated.projects.map((p) => [p.id, p.directory])).toEqual([
      ["p1", "/moved"],
      ["p2", "/r"],
    ])
  })

  it("marks a project changed when one of its sessions changes", () => {
    const later = applyFrame(snap, wire(`{"result":[{"type":"session.updated","session":${SESSION()}}]}`), 9)

    expect(later.projects[0]?.changedAt).toBe(9)
  })

  it("drops a removed project and its sessions, not a session that shares its id", () => {
    const removed = step(snap, wire(`{"result":[{"type":"project.removed","projectId":"p1"}]}`))

    expect(removed.projects).toEqual([])
    expect(removed.sessions).toEqual([])
  })

  it("drops only the named machine's project when a removal carries a machine", () => {
    const remote = PROJECT.replace('"repositories":[]', '"repositories":[],"machine":"m1"')
    const both = step(snap, wire(`{"result":[{"type":"project.updated","project":${remote}}]}`))
    const removed = step(both, wire(`{"result":[{"type":"project.removed","projectId":"p1","machine":"m1"}]}`))

    expect(removed.projects.map((p) => p.machine)).toEqual([LOCAL])
    expect(removed.sessions).toHaveLength(1)
  })

  it("tracks machines and says it is reconnecting when the watch ends with an error", () => {
    const up = step(
      snap,
      wire(`{"result":[{"type":"machine.updated","machine":{"name":"mini","status":"connected"}}]}`),
    )

    expect(up.machines).toEqual([{ name: "mini", state: "connected", why: "" }])
    expect(step(up, wire(`{"result":[{"type":"machine.removed","machine":"mini"}]}`)).machines).toEqual([])
    expect(step(up, wire(`{"error":{"_tag":"Forbidden"}}`)).note).toBe("Reconnecting to vibest…")
  })

  const HARNESS = (type: string, machine = "") =>
    `{"type":"harness.updated","harness":{"harnessId":"pi","binary":"pi","status":{"type":"${type}","message":"raw"},"listing":{"type":"pending"}}${machine}}`

  const MINI = (state: string) =>
    `{"result":[{"type":"machine.updated","machine":{"name":"mini","status":"${state}"}}]}`

  it("applies a harness event to the listed harnesses of its machine", () => {
    const listed = harnessesListed(harnessesListed(snap, LOCAL, []), "mini", [])
    const here = step(listed, wire(`{"result":[${HARNESS("missing")}]}`))
    const there = step(here, wire(`{"result":[${HARNESS("available", ',"machine":"mini"')}]}`))

    expect(there.harnesses).toEqual([
      { machine: LOCAL, progress: "listed", harnesses: [{ id: "pi", availability: "missing" }] },
      { machine: "mini", progress: "listed", harnesses: [{ id: "pi", availability: "available" }] },
    ])
  })

  it("forgets every harness list on a new snapshot", () => {
    const listed = harnessesListed(snap, LOCAL, [])

    expect(
      step(listed, wire(`{"result":[{"type":"snapshot","projects":[],"sessions":[],"statuses":[],"machines":[]}]}`))
        .harnesses,
    ).toEqual([])
  })

  it("forgets a machine's harness list when the machine connects, disconnects or is removed, not when it only reports again", () => {
    const up = step(snap, wire(MINI("connected")))
    const listed = harnessesListed(listingHarnesses(up, "mini"), "mini", [])

    expect(step(listed, wire(MINI("connected"))).harnesses).toHaveLength(1)
    expect(step(listed, wire(MINI("unreachable"))).harnesses).toEqual([])
    expect(step(listed, wire(`{"result":[{"type":"machine.removed","machine":"mini"}]}`)).harnesses).toEqual([])
  })

  it("publishes harness lists apart from the rest, so one changing leaves the other's text the same", () => {
    const before = published(snap)
    const listed = published(harnessesListed(snap, LOCAL, []))

    const renamed = published(
      step(snap, wire(`{"result":[{"type":"project.updated","project":${PROJECT.replace("/r", "/q")}}]}`)),
    )

    expect(listed.view).toBe(before.view)
    expect(listed.harnesses).not.toBe(before.harnesses)
    expect(renamed.harnesses).toBe(before.harnesses)
    expect(renamed.view).not.toBe(before.view)
  })

  it("reads back what it published, and an empty store as a state with the given note", () => {
    const state = harnessesListed(snap, LOCAL, [])
    const { view, harnesses } = published(state)

    expect({ ...viewOf(view, "x"), harnesses: harnessListsOf(harnesses) }).toEqual(state)
    expect(viewOf("", "Connecting…")).toMatchObject({ projects: [], note: "Connecting…" })
    expect(harnessListsOf("")).toEqual([])
  })

  it("knows the first snapshot of a connection from every later change", () => {
    const connecting = emptyState("Connecting…")

    expect(firstDelivery(connecting, snap)).toBe(true)
    expect(firstDelivery(snap, snap)).toBe(false)
    expect(firstDelivery(connecting, connecting)).toBe(false)
    expect(firstDelivery(snap, { ...snap, note: "Reconnecting to vibest…" })).toBe(false)
  })
})
