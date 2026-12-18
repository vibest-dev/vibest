import { describe, expect, it } from "vitest"

import { harnessesConnected } from "./harness-list.ts"
import { projectGroups } from "./project-groups.ts"
import { DEVBOX, LOCAL, MINI, environmentOf, sessionOf } from "./vibest-mock.ts"
import { environmentPlace, type WatchedState } from "./vibest-model.ts"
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
  withInventory,
} from "./watch-state.ts"

const NOW = 7

const envelope = (environmentId = LOCAL) => `"eventId":"evt_1","createdAt":1,"environmentId":"${environmentId}"`

const event = (type: string, data: string, environmentId = LOCAL): Item =>
  JSON.parse(`{"type":"${type}",${envelope(environmentId)},"data":${data}}`)

const PROJECT = (id = "p1", directory = "/r") =>
  JSON.parse(`{"projectId":"${id}","directory":"${directory}","archivedAt":null,"repositories":[]}`)

const SESSION = (title = "entry", environmentId = LOCAL) =>
  sessionOf({
    sessionId: "s1",
    title,
    environmentId,
    projectId: "p1",
    runtime: "hc",
    terminal: { runtime: "hc", target: { address: environmentId === LOCAL ? "t1r" : "hc-mini/t1r", socket: "/s" } },
  }).session

const STATUS = (status: string, branch = "main") =>
  JSON.parse(
    `{"environmentId":"${LOCAL}","sessionId":"s1","status":"${status}","git":{"type":"known","branch":"${branch}","pushed":true,"saved":true,"why":""}}`,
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
  localKind: "laptop",
}

const connected = (environmentId = LOCAL) => event("server.connected", '{"stream":"s"}', environmentId)

const status = (s: string) => event("session.status", `{"status":${JSON.stringify(STATUS(s))}}`)

class Client {
  order = new ListOrder()
  reads: ListRead[] = []
  state: WatchedState = withInventory(emptyState("Connecting…"), { environmentId: LOCAL, data: [] })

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
  it("does not read local lists for a connection with no source owner", () => {
    const missing = JSON.parse('{"type":"server.connected","data":{"stream":"s"}}')
    expect(() => new ListOrder().arrive(missing)).toThrow("Missing event source environment ID")
  })

  it("asks for the lists on server.connected and shows them, with the note cleared, once they are answered", () => {
    const client = new Client().deliver(connected())

    expect(client.reads).toEqual([{ environmentId: LOCAL, id: 1 }])
    expect(client.state.note).toBe("Connecting…")

    client.answer(client.reads[0]!, LISTS)

    expect(client.state.note).toBe("")
    expect(client.state.projects).toEqual([{ project: PROJECT(), environmentId: LOCAL, changedAt: NOW }])
    expect(client.state.sessions[0]).toMatchObject({
      session: { sessionId: "s1" },
      status: "working",
      branch: "main",
      address: "t1r",
    })
    expect(client.state.harnesses).toEqual([
      { environmentId: LOCAL, harnesses: [{ id: "pi", availability: "available" }] },
    ])
    expect(client.state.localKind).toBe("laptop")
  })

  it("applies an event that arrives while the read is in flight after the read's answer, so the list's older row does not replace it", () => {
    const client = new Client().deliver(connected())

    client.deliver(status("blocked"), event("session.updated", `{"session":${JSON.stringify(SESSION("renamed"))}}`))

    expect(client.state.sessions).toEqual([])

    client.answer(client.reads[0]!, LISTS)

    expect(client.state.sessions[0]).toMatchObject({ session: { title: "renamed" }, status: "blocked" })
  })

  it("ignores the answer of a read that a newer server.connected replaced, and applies the events held for the newer one", () => {
    const client = new Client().deliver(connected(), status("blocked"), connected(), status("working"))
    const [stale, fresh] = client.reads

    client.answer(stale!, { ...LISTS, sessions: [SESSION("stale")] })

    expect(client.state.sessions).toEqual([])

    client.answer(fresh!, LISTS)

    expect(client.state.sessions[0]).toMatchObject({ session: { title: "entry" }, status: "working" })
  })

  it("reads and replays only the connecting peer’s rows when session ids overlap", () => {
    const client = ready().deliver(
      connected(MINI),
      event("session.updated", `{"session":${JSON.stringify(SESSION("late", MINI))}}`, MINI),
      event("session.status", JSON.stringify({ status: { ...STATUS("blocked"), environmentId: MINI } }), MINI),
      status("idle"),
    )

    expect(client.reads[1]).toEqual({ environmentId: MINI, id: 2 })
    expect(client.state.sessions.map((s) => [s.session.sessionId, s.status])).toEqual([["s1", "idle"]])

    client.answer(client.reads[1]!, {
      projects: [{ ...PROJECT("p9", "/m"), environmentId: MINI }],
      sessions: [SESSION("listed", MINI)],
      statuses: [],
      harnesses: [],
    })

    expect(client.state.sessions.map((s) => [s.session.sessionId, s.session.environmentId, s.session.title])).toEqual([
      ["s1", LOCAL, "entry"],
      ["s1", MINI, "late"],
    ])
    expect(client.state.sessions.map((s) => s.status)).toEqual(["idle", "blocked"])
    expect(client.state.projects.map((p) => [p.project.projectId, p.environmentId])).toEqual([
      ["p1", LOCAL],
      ["p9", MINI],
    ])
    expect(client.state.localKind).toBe("laptop")
  })
})

describe("events after the lists", () => {
  it("only uses hc addresses projected for this computer and never guesses a machine from an owner", () => {
    const peer = SESSION("remote", MINI)
    const client = ready().deliver(event("session.updated", JSON.stringify({ session: peer }), MINI))
    expect(client.state.sessions.map((s) => s.address)).toEqual(["t1r", "hc-mini/t1r"])
    client.deliver(
      event(
        "session.updated",
        JSON.stringify({
          session: { ...peer, terminal: { runtime: "hc", environmentId: MINI, target: { address: "t1r" } } },
        }),
        MINI,
      ),
    )
    expect(client.state.sessions.map((s) => s.address)).toEqual(["t1r", null])
    client.deliver(event("project.updated", JSON.stringify({ project: PROJECT() }), MINI))
    const remote = projectGroups(client.state).find((group) => group.members[0]?.environmentId === MINI)!

    expect(remote.tops).toEqual([client.state.sessions[1]])
    client.deliver(event("session.removed", '{"sessionId":"s1","projectId":"p1"}', MINI))
    expect(client.state.sessions.map((s) => s.session.environmentId)).toEqual([LOCAL])
  })

  it("discards cached local flags and native addresses if a different daemon serves the next stream", () => {
    const state = withInventory(ready().state, {
      environmentId: MINI,
      data: [environmentOf(LOCAL, "old", "connected")],
    })

    expect(state.sessions).toEqual([])
    expect(state.projects).toEqual([])
    expect(state.localEnvironmentId).toBe(MINI)
  })

  it("keeps only the checked-out branches of a multi-repository session", () => {
    const multi = { ...STATUS("idle"), git: { ...STATUS("idle").git, branch: "web=fix/a\napi=\nweb2=main" } }

    expect(
      ready().deliver(event("session.status", `{"status":${JSON.stringify(multi)}}`)).state.sessions[0]?.branch,
    ).toBe("fix/a, main")
  })

  it("keeps a session's observed status when its row updates, and drops removed ones by id and machine", () => {
    const client = ready().deliver(event("session.updated", `{"session":${JSON.stringify(SESSION("renamed"))}}`))

    expect(client.state.sessions.map((s) => [s.session.title, s.status])).toEqual([["renamed", "working"]])
    expect(
      client.deliver(event("session.removed", '{"sessionId":"s1","projectId":"p1"}', MINI)).state.sessions,
    ).toHaveLength(1)
    expect(client.deliver(event("session.removed", '{"sessionId":"s1","projectId":"p1"}')).state.sessions).toEqual([])
  })

  it("drops stopped and archived sessions from the lists and from live updates", () => {
    const listed = ready()

    listed.deliver(connected())
    listed.answer(listed.reads.at(-1)!, {
      ...LISTS,
      sessions: [SESSION(), { ...SESSION("old"), sessionId: "s_old", state: "stopped" as const }],
    })
    expect(listed.state.sessions.map((s) => s.session.sessionId)).toEqual(["s1"])

    for (const state of ["stopped", "archived"] as const) {
      const client = ready()

      client.deliver(event("session.updated", `{"session":${JSON.stringify({ ...SESSION("entry"), state })}}`))
      expect(client.state.sessions).toEqual([])
    }
  })

  it("publishes the affected session key for updates no longer in the live list", () => {
    const stopped = { ...SESSION("Reviewer", MINI), state: "stopped" }
    const client = ready().deliver(event("session.updated", JSON.stringify({ session: stopped }), MINI))
    client.deliver(event("session.removed", '{"sessionId":"s1","projectId":"p1"}'))
    client.deliver(event("session.updated", JSON.stringify({ session: { ...SESSION(), sessionId: "s2" } })))

    expect(viewOf(published(client.state).view, "").pastSessionEvents).toEqual({
      [MINI + ":s1"]: "evt_1",
      [LOCAL + ":s1"]: "evt_1",
    })
  })

  it("drops a removed project with its sessions", () => {
    const removed = ready().deliver(event("project.removed", '{"projectId":"p1"}')).state

    expect(removed.projects).toEqual([])
    expect(removed.sessions).toEqual([])
  })

  it("keeps equal labels separate and invalidates an in-flight list for a removed owner", () => {
    const peer = { ...environmentOf(MINI, "box", "connected"), kind: "mac-mini" }
    const other = environmentOf(DEVBOX, "box", "connected")

    const up = ready().deliver(
      event("environment.updated", JSON.stringify({ environment: peer })),
      event("environment.updated", JSON.stringify({ environment: other })),
      connected(MINI),
    )

    expect(up.state.environments.map((e) => e.environmentId)).toEqual([MINI, DEVBOX])
    expect(environmentPlace(up.state, MINI).label).not.toBe(environmentPlace(up.state, DEVBOX).label)
    expect(kindsOf(up.state)).toEqual({ local: "laptop", [MINI]: "mac-mini" })
    up.deliver(
      JSON.parse(
        `{"type":"environment.removed",${envelope()},"durable":{"aggregateId":"${MINI}","seq":1,"version":1},"data":{"environmentId":"${MINI}"}}`,
      ),
    )
    up.answer(up.reads[1]!, { ...LISTS, sessions: [SESSION("late", MINI)] })
    expect(up.state.environments.map((e) => e.environmentId)).toEqual([DEVBOX])
    expect(up.state.sessions.map((s) => s.session.environmentId)).toEqual([LOCAL])
  })

  it("forgets a peer's harness list when it disconnects, not when it only reports again", () => {
    const update = (status: "connected" | "unreachable") =>
      event("environment.updated", JSON.stringify({ environment: environmentOf(MINI, "mini", status) }))

    const client = ready().deliver(update("connected"))

    client.state = harnessesConnected(client.state, MINI, [HARNESS("available")])
    client.deliver(event("harness.updated", `{"harness":${JSON.stringify(HARNESS("missing"))}}`, MINI))

    expect(client.state.harnesses[1]).toEqual({
      environmentId: MINI,
      harnesses: [{ id: "pi", availability: "missing" }],
    })
    expect(client.deliver(update("connected")).state.harnesses).toHaveLength(2)
    client.deliver(connected(MINI), update("unreachable"))
    client.answer(client.reads[1]!, LISTS)
    expect(client.state.harnesses).toHaveLength(1)
  })

  it("keeps the latest of each issue and the recent turn replies, ignoring facts it does not fold", () => {
    const ISSUE = (title: string) =>
      `{"issue":{"issueId":"iss_1","projectId":"p1","number":1,"title":"${title}","status":"todo","sessions":[],"artifacts":[]}}`

    const ended = (id: string, reply: string, environmentId = LOCAL): Item =>
      JSON.parse(
        `{"type":"session.execution.completed","environmentId":"${environmentId}","eventId":"${id}","createdAt":3,"durable":{"aggregateId":"s1","seq":1,"version":1},"data":{"sessionId":"s1","executionId":1,"reply":"${reply}"}}`,
      )

    const client = ready()
    const sessions = client.state.sessions

    client.deliver(
      event("issue.updated", ISSUE("one")),
      event("issue.updated", ISSUE("two")),
      event("issue.updated", ISSUE("remote"), MINI),
      ended("evt_a", "Done."),
      ended("evt_a", "Remote.", MINI),
      JSON.parse(
        `{"type":"session.renamed",${envelope()},"durable":{"aggregateId":"s1","seq":2,"version":1},"data":{"sessionId":"s1","title":"x"}}`,
      ),
    )

    expect(client.state.issues.map((issue) => [issue.environmentId, issue.title])).toEqual([
      [LOCAL, "two"],
      [MINI, "remote"],
    ])
    expect(client.state.replies).toEqual([
      { environmentId: LOCAL, sessionId: "s1", reply: { id: "evt_a", created: 3, reply: "Done." } },
      { environmentId: MINI, sessionId: "s1", reply: { id: "evt_a", created: 3, reply: "Remote." } },
    ])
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
    const root = sessionOf({ sessionId: "root", address: "t1r" })
    const child = sessionOf({ sessionId: "child", parentSessionId: "root", address: "t1r" })
    const orphan = sessionOf({ sessionId: "orphan", parentSessionId: "root", environmentId: MINI, address: "mini/t1r" })

    expect(leading([root, child, orphan]).map((s) => [s.session.sessionId, s.parent])).toEqual([
      ["root", null],
      ["child", "root"],
      ["orphan", null],
    ])
  })

  it("lets a running session lead when its parent is still listed but has exited", () => {
    const base = ready().state

    const sessions = [
      sessionOf({ sessionId: "root", projectId: "p1", address: null }),
      sessionOf({ sessionId: "child", projectId: "p1", parentSessionId: "root", address: "t1r" }),
      sessionOf({ sessionId: "kept", projectId: "p1", parentSessionId: "archived", address: "t1r" }),
    ]

    const shown = watchState({ ...base, sessions })

    expect(shown.sessions.map((s) => [s.session.sessionId, s.parent])).toEqual([
      ["root", null],
      ["child", null],
      ["kept", null],
    ])
    expect(watchState(shown).sessions.map((s) => s.parent)).toEqual(shown.sessions.map((s) => s.parent))
    expect(
      viewOf(published({ ...base, sessions }).view, "").sessions.map((s) => [s.session.sessionId, s.parent]),
    ).toEqual(shown.sessions.map((s) => [s.session.sessionId, s.parent]))
    expect(projectGroups(shown).flatMap((g) => g.tops.map((s) => s.session.sessionId))).toEqual(["child", "kept"])
  })

  it("gives a session on an environment that is not connected no address, so opening its project picks one it can show", () => {
    const base = ready().state

    const sessions = [
      sessionOf({ sessionId: "here", projectId: "p1", address: "t1" }),
      sessionOf({ sessionId: "away", projectId: "p1", environmentId: DEVBOX, address: "devbox/t2" }),
      sessionOf({ sessionId: "mini", projectId: "p1", environmentId: MINI, address: "mini/t3" }),
    ]

    const environments = [environmentOf(DEVBOX, "devbox", "unreachable"), environmentOf(MINI, "mac-mini", "connected")]
    const shown = watchState({ ...base, environments, sessions })

    expect(shown.sessions.map((s) => [s.session.sessionId, s.address])).toEqual([
      ["here", "t1"],
      ["away", null],
      ["mini", "mini/t3"],
    ])
  })
})
