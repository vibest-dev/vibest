import { describe, expect, it } from "vitest"

import { harnessesConnected } from "./harness-list.ts"
import { projectGroups } from "./project-groups.ts"
import { LOCAL, type WatchedState } from "./vibest-model.ts"
import {
  applyEvent,
  emptyState,
  firstDelivery,
  harnessListsOf,
  issuesOf,
  type Item,
  kindsOf,
  ListOrder,
  type ListRead,
  type Lists,
  listsRead,
  leading,
  published,
  repliesOf,
  RECENT_REPLIES,
  viewOf,
  watchState,
} from "./watch-state.ts"

const NOW = 7

const envelope = (machine?: string) =>
  `"eventId":"evt_1","createdAt":1${machine === undefined ? "" : `,"machine":"${machine}"`}`

const event = (type: string, data: string, machine?: string): Item =>
  JSON.parse(`{"type":"${type}",${envelope(machine)},"data":${data}}`)

const PROJECT = (id = "p1", directory = "/r") =>
  JSON.parse(`{"projectId":"${id}","directory":"${directory}","archivedAt":null,"repositories":[]}`)

const SESSION = (title = "entry", machine?: string) =>
  JSON.parse(
    `{"sessionId":"${machine === undefined ? "s1" : `${machine}/s1`}","projectId":"p1","parentSessionId":null,"title":"${title}",` +
      `"agent":"general","harness":"pi","provider":null,"model":null,"runtime":"hc","directory":"/r",` +
      `"terminal":{"runtime":"hc","target":{"address":"t1r","socket":"/s"}},"to":[],"task":null,"execution":null,` +
      `"state":"idle","createdAt":1,"activeAt":5${machine === undefined ? "" : `,"machine":"${machine}"`}}`,
  )

const STATUS = (status: string, branch = "main", finished = 0) =>
  JSON.parse(
    `{"sessionId":"s1","status":"${status}","finishedTurns":${finished},"git":{"type":"known","branch":"${branch}","pushed":true,"saved":true,"why":""}}`,
  )

const HARNESS = (type: string) =>
  JSON.parse(
    `{"harnessId":"pi","binary":"pi","status":{"type":"${type}","message":"raw"},"listing":{"type":"pending"}}`,
  )

const LISTS: Lists = {
  projects: [PROJECT()],
  sessions: [SESSION()],
  statuses: [STATUS("working")],
  harnesses: [HARNESS("available")],
  machines: [],
  machineKind: "laptop",
}

const connected = (machine?: string) => event("server.connected", '{"stream":"s"}', machine)

const status = (s: string) => event("session.status", `{"status":${JSON.stringify(STATUS(s))}}`)

class Client {
  order = new ListOrder()
  reads: ListRead[] = []
  state: WatchedState = emptyState("Connecting…")

  deliver(...events: Item[]): this {
    for (const each of events) {
      const { apply, read } = this.order.arrive(each)

      this.state = apply.reduce((state, next) => applyEvent(state, next, NOW), this.state)

      if (read !== null) this.reads.push(read)
    }

    return this
  }

  answer(read: ListRead, lists: Lists): this {
    const held = this.order.settle(read)

    if (held !== null) this.state = listsRead(this.state, read, lists, held, NOW)

    return this
  }
}

const ready = () => {
  const client = new Client().deliver(connected())

  return client.answer(client.reads[0]!, LISTS)
}

describe("the lists read after server.connected", () => {
  it("asks for the lists on server.connected and shows them, with the note cleared, once they are answered", () => {
    const client = new Client().deliver(connected())

    expect(client.reads).toEqual([{ machine: LOCAL, id: 1 }])
    expect(client.state.note).toBe("Connecting…")

    client.answer(client.reads[0]!, LISTS)

    expect(client.state.note).toBe("")
    expect(client.state.projects).toEqual([
      { id: "p1", machine: LOCAL, directory: "/r", repositories: [], changedAt: NOW },
    ])
    expect(client.state.sessions[0]).toMatchObject({ id: "s1", status: "working", branch: "main", terminal: "t1r" })
    expect(client.state.harnesses).toEqual([{ machine: LOCAL, harnesses: [{ id: "pi", availability: "available" }] }])
    expect(client.state.machineKind).toBe("laptop")
  })

  it("applies an event that arrives while the read is in flight after the read's answer, so the list's older row does not replace it", () => {
    const client = new Client().deliver(connected())

    client.deliver(status("blocked"), event("session.updated", `{"session":${JSON.stringify(SESSION("renamed"))}}`))

    expect(client.state.sessions).toEqual([])

    client.answer(client.reads[0]!, LISTS)

    expect(client.state.sessions[0]).toMatchObject({ name: "renamed", status: "blocked" })
  })

  it("ignores the answer of a read that a newer server.connected replaced, and applies the events held for the newer one", () => {
    const client = new Client().deliver(connected(), status("blocked"), connected(), status("done"))
    const [stale, fresh] = client.reads

    client.answer(stale!, { ...LISTS, sessions: [SESSION("stale")] })

    expect(client.state.sessions).toEqual([])

    client.answer(fresh!, LISTS)

    expect(client.state.sessions[0]).toMatchObject({ name: "entry", status: "done" })
  })

  it("reads another machine's lists on its relayed server.connected and replaces only that machine's rows, holding only its events", () => {
    const client = ready().deliver(
      connected("mini"),
      event("session.updated", `{"session":${JSON.stringify(SESSION("late", "mini"))}}`, "mini"),
      status("idle"),
    )

    expect(client.reads[1]).toEqual({ machine: "mini", id: 2 })
    expect(client.state.sessions.map((s) => [s.id, s.status])).toEqual([["s1", "idle"]])

    client.answer(client.reads[1]!, {
      projects: [{ ...PROJECT("p9", "/m"), machine: "mini" }],
      sessions: [SESSION("listed", "mini")],
      statuses: [],
      harnesses: [],
    })

    expect(client.state.sessions.map((s) => [s.id, s.machine, s.name])).toEqual([
      ["s1", LOCAL, "entry"],
      ["mini/s1", "mini", "late"],
    ])
    expect(client.state.projects.map((p) => [p.id, p.machine])).toEqual([
      ["p1", LOCAL],
      ["p9", "mini"],
    ])
    expect(client.state.machineKind).toBe("laptop")
  })
})

describe("events after the lists", () => {
  it("keeps only the checked-out branches of a multi-repository session", () => {
    const multi = { ...STATUS("idle"), git: { ...STATUS("idle").git, branch: "web=fix/a\napi=\nweb2=main" } }

    expect(
      ready().deliver(event("session.status", `{"status":${JSON.stringify(multi)}}`)).state.sessions[0]?.branch,
    ).toBe("fix/a, main")
  })

  it("keeps a session's observed status when its row updates, and drops removed ones by id and machine", () => {
    const client = ready().deliver(event("session.updated", `{"session":${JSON.stringify(SESSION("renamed"))}}`))

    expect(client.state.sessions.map((s) => [s.name, s.status])).toEqual([["renamed", "working"]])
    expect(
      client.deliver(event("session.removed", '{"sessionId":"s1","projectId":"p1"}', "mini")).state.sessions,
    ).toHaveLength(1)
    expect(client.deliver(event("session.removed", '{"sessionId":"s1","projectId":"p1"}')).state.sessions).toEqual([])
  })

  it("drops a removed project with its sessions", () => {
    const removed = ready().deliver(event("project.removed", '{"projectId":"p1"}')).state

    expect(removed.projects).toEqual([])
    expect(removed.sessions).toEqual([])
  })

  it("tracks machines and drops a removed machine's rows", () => {
    const up = ready().deliver(
      event(
        "machine.updated",
        '{"machine":{"name":"mini","machineId":"m","target":"t","status":"connected","kind":"mac-mini"}}',
      ),
    )

    expect(up.state.machines).toEqual([{ name: "mini", state: "connected", why: "", kind: "mac-mini" }])
    expect(kindsOf(up.state)).toEqual({ [LOCAL]: "laptop", mini: "mac-mini" })

    up.deliver(
      JSON.parse(
        `{"type":"machine.removed",${envelope()},"durable":{"aggregateId":"mini","seq":1,"version":1},"data":{"name":"mini"}}`,
      ),
    )

    expect(up.state.machines).toEqual([])
  })

  it("forgets a machine's harness list when it disconnects, not when it only reports again", () => {
    const MINI = (state: string) =>
      event("machine.updated", `{"machine":{"name":"mini","machineId":"m","target":"t","status":"${state}"}}`)

    const client = ready().deliver(MINI("connected"))

    client.state = harnessesConnected(client.state, "mini", [HARNESS("available")])
    client.deliver(event("harness.updated", `{"harness":${JSON.stringify(HARNESS("missing"))}}`, "mini"))

    expect(client.state.harnesses[1]).toEqual({ machine: "mini", harnesses: [{ id: "pi", availability: "missing" }] })
    expect(client.deliver(MINI("connected")).state.harnesses).toHaveLength(2)
    expect(client.deliver(MINI("unreachable")).state.harnesses).toHaveLength(1)
  })

  it("keeps the latest of each issue and the recent turn replies, ignoring facts it does not fold", () => {
    const ISSUE = (title: string) =>
      `{"issue":{"issueId":"iss_1","projectId":"p1","number":1,"title":"${title}","status":"todo","sessions":[],"artifacts":[]}}`

    const ended = (id: string, reply: string): Item =>
      JSON.parse(
        `{"type":"session.execution.succeeded","eventId":"${id}","createdAt":3,"durable":{"aggregateId":"s1","seq":1,"version":1},"data":{"sessionId":"s1","executionId":1,"reply":"${reply}"}}`,
      )

    const client = ready()
    const sessions = client.state.sessions

    client.deliver(
      event("issue.updated", ISSUE("one")),
      event("issue.updated", ISSUE("two")),
      ended("evt_a", "Done."),
      JSON.parse(
        `{"type":"session.renamed",${envelope()},"durable":{"aggregateId":"s1","seq":2,"version":1},"data":{"sessionId":"s1","title":"x"}}`,
      ),
    )

    expect(client.state.issues.map((issue) => issue.title)).toEqual(["two"])
    expect(client.state.replies).toEqual([{ sessionId: "s1", reply: { id: "evt_a", created: 3, reply: "Done." } }])
    expect(client.state.sessions).toEqual(sessions)
    expect(
      client.deliver(...Array.from({ length: RECENT_REPLIES + 5 }, (_, i) => ended(`evt_${i}`, "r"))).state.replies,
    ).toHaveLength(RECENT_REPLIES)
  })

  it("publishes harness lists, issues and replies apart from the view, and reads back what it published", () => {
    const client = ready()
    const before = published(client.state)

    const renamed = published(
      client.deliver(event("project.updated", `{"project":${JSON.stringify(PROJECT("p1", "/q"))}}`)).state,
    )

    expect(renamed.harnesses).toBe(before.harnesses)
    expect(renamed.view).not.toBe(before.view)

    const { view, harnesses, issues, replies } = before

    expect({
      ...viewOf(view, "x"),
      harnesses: harnessListsOf(harnesses),
      issues: issuesOf(issues),
      replies: repliesOf(replies),
    }).toEqual(ready().state)
    expect(viewOf("", "Connecting…")).toMatchObject({ projects: [], note: "Connecting…" })
    expect(harnessListsOf("")).toEqual([])
  })

  it("knows the first answered read of a connection from every later change", () => {
    const connecting = emptyState("Connecting…")
    const snap = ready().state

    expect(firstDelivery(connecting, snap)).toBe(true)
    expect(firstDelivery(snap, snap)).toBe(false)
    expect(firstDelivery(connecting, connecting)).toBe(false)
    expect(firstDelivery(snap, { ...snap, note: "Reconnecting to vibest…" })).toBe(false)
  })
})

describe("leading", () => {
  it("lets a session whose parent exited or was archived lead its own tree", () => {
    const [root, child, orphan] = ready().state.sessions.flatMap((s) => [
      { ...s, id: "root" },
      { ...s, id: "child", parentId: "root" },
      { ...s, id: "orphan", parentId: "gone" },
    ])

    expect(leading([root!, child!, orphan!]).map((s) => [s.id, s.parentId])).toEqual([
      ["root", null],
      ["child", "root"],
      ["orphan", null],
    ])
  })

  it("lets a running session lead when its parent is still listed but has exited", () => {
    const base = ready().state

    const [root, child, kept] = base.sessions.flatMap((s) => [
      { ...s, id: "root", terminal: null },
      { ...s, id: "child", parentId: "root" },
      { ...s, id: "kept", parentId: "archived" },
    ])

    const sessions = [root!, child!, kept!]
    const shown = watchState({ ...base, sessions })

    expect(shown.sessions.map((s) => [s.id, s.parentId])).toEqual([
      ["root", null],
      ["child", null],
      ["kept", null],
    ])
    expect(watchState(shown).sessions.map((s) => s.parentId)).toEqual(shown.sessions.map((s) => s.parentId))
    expect(viewOf(published({ ...base, sessions }).view, "").sessions.map((s) => [s.id, s.parentId])).toEqual(
      shown.sessions.map((s) => [s.id, s.parentId]),
    )
    expect(projectGroups(shown).flatMap((g) => g.tops.map((s) => s.id))).toEqual(["child", "kept"])
  })
})
