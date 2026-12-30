import { describe, expect, it } from "vitest"

import { DEVBOX, LOCAL, MINI, environmentOf, sessionOf } from "../fakes/vibest-mock.ts"
import { harnessesConnected } from "../src/harness-list.ts"
import { projectGroups } from "../src/project-groups.ts"
import { environmentPlace, type WatchedState } from "../src/vibest-model.ts"
import {
  applyEvent,
  emptyState,
  harnessListsOf,
  issuesOf,
  type Item,
  kindsOf,
  ListOrder,
  type ListRead,
  type Lists,
  listsRead,
  placed,
  projectsRead,
  published,
  repliesOf,
  RECENT_REPLIES,
  viewOf,
  withInventory,
} from "../src/watch-state.ts"

const NOW = 7

const envelope = (environmentId = LOCAL) => `"eventId":"evt_1","createdAt":1,"environmentId":"${environmentId}"`

const event = (type: string, data: string, environmentId = LOCAL): Item =>
  JSON.parse(`{"type":"${type}",${envelope(environmentId)},"data":${data}}`)

const PROJECT = (id = "p1", directory = "/r") =>
  JSON.parse(`{"projectId":"${id}","directory":"${directory}","archivedAt":null,"repositories":[]}`)

const SESSION = (title = "Plan the release", environmentId = LOCAL) =>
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

    expect(client.state.sessions[0]).toMatchObject({ session: { title: "Plan the release" }, status: "working" })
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
      ["s1", LOCAL, "Plan the release"],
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
  it("keeps a peer's session in its own project and drops it by id and machine", () => {
    const peer = SESSION("remote", MINI)
    const client = ready().deliver(event("session.updated", JSON.stringify({ session: peer }), MINI))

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

  it("leaves the projects as they are when a session changes or goes", () => {
    const client = ready()
    const { projects } = client.state

    client.deliver(event("session.updated", `{"session":${JSON.stringify(SESSION("renamed"))}}`))
    expect(client.state.projects).toBe(projects)
    client.deliver(event("session.removed", '{"sessionId":"s1","projectId":"p1"}'))
    expect(client.state.projects).toBe(projects)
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

      client.deliver(
        event("session.updated", `{"session":${JSON.stringify({ ...SESSION("Plan the release"), state })}}`),
      )
      expect(client.state.sessions).toEqual([])
    }
  })

  describe("an agent without a terminal", () => {
    const turn = (executionId: number, outcome: "completed" | "failed" | null) => ({
      executionId,
      outcome,
      summary: "",
      endedAt: outcome === null ? null : 1,
    })

    const agent = { ...SESSION("Reviewer"), terminal: null, parentSessionId: "s0" }
    const atRest = { ...agent, execution: turn(1, "completed") }
    const waiting = { ...atRest, state: "queued" as const }
    const working = { ...agent, state: "running" as const, terminal: SESSION().terminal, execution: turn(2, null) }

    const updated = (session: WatchedState["sessions"][number]["session"]) =>
      event("session.updated", JSON.stringify({ session }))

    const shown = (client: Client) => client.state.sessions.map((s) => s.session.state)

    it("leaves when it exits, and an update after that does not bring it back", () => {
      const client = ready().deliver(updated(working), updated({ ...atRest, execution: turn(2, "completed") }))

      expect(shown(client)).toEqual([])
      expect(shown(client.deliver(updated({ ...atRest, title: "Renamed" })))).toEqual([])
    })

    it("stays while it waits for its first start", () => {
      for (const first of [
        { ...agent, task: "Review it", state: "queued" as const },
        { ...agent, task: "Review it" },
        { ...agent, execution: turn(1, null) },
      ])
        expect(shown(ready().deliver(updated(first)))).toHaveLength(1)
    })

    it("stays all the time while a message starts it again, from the queue to its new turn", () => {
      const client = ready()
      const seen = [waiting, atRest, atRest, working].map((s) => shown(client.deliver(updated(s))))

      expect(seen).toEqual([["queued"], ["open"], ["open"], ["running"]])
    })

    it("stays when the list was read between the queue and its new turn", () => {
      const client = new Client().deliver(connected())

      expect(client.answer(client.reads[0]!, { ...LISTS, sessions: [atRest] }).state.sessions).toHaveLength(1)
      expect(shown(client.deliver(updated(atRest)))).toEqual(["open"])
      expect(shown(client.deliver(updated(working)))).toEqual(["running"])
    })

    it("leaves when the turn it was started for has failed", () => {
      const client = ready().deliver(updated(waiting), updated(atRest))

      expect(shown(client.deliver(updated({ ...atRest, execution: turn(2, "failed") })))).toEqual([])
    })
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

  it("keeps the latest of each issue and of each session's replies, ignoring facts it does not fold", () => {
    const ISSUE = (title: string) =>
      `{"issue":{"issueId":"iss_1","projectId":"p1","number":1,"title":"${title}","status":"todo","sessions":[],"artifacts":[]}}`

    const ended = (id: string, reply: string, environmentId = LOCAL, sessionId = "s1"): Item =>
      JSON.parse(
        `{"type":"session.execution.completed","environmentId":"${environmentId}","eventId":"${id}","createdAt":3,"durable":{"aggregateId":"${sessionId}","seq":1,"version":1},"data":{"sessionId":"${sessionId}","executionId":1,"reply":"${reply}"}}`,
      )

    const client = ready()
    const sessions = client.state.sessions

    client.deliver(
      event("issue.updated", ISSUE("one")),
      event("issue.updated", ISSUE("two")),
      event("issue.updated", ISSUE("remote"), MINI),
      ended("evt_a", "Working on it."),
      ended("evt_b", "Done."),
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
      { environmentId: LOCAL, sessionId: "s1", reply: { id: "evt_b", created: 3, reply: "Done." } },
      { environmentId: MINI, sessionId: "s1", reply: { id: "evt_a", created: 3, reply: "Remote." } },
    ])
    expect(client.state.sessions).toEqual(sessions)
    expect(
      client.deliver(...Array.from({ length: RECENT_REPLIES + 5 }, (_, i) => ended(`evt_${i}`, "r", LOCAL, `s${i}`)))
        .state.replies,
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
      harnesses: harnessListsOf(JSON.stringify(harnesses)),
      issues: issuesOf(JSON.stringify(issues)),
      replies: repliesOf(JSON.stringify(replies)),
    }).toEqual(ready().state)
    expect(viewOf("", "Connecting…")).toMatchObject({ projects: [], note: "Connecting…" })
    expect(harnessListsOf("")).toEqual([])
  })
})

describe("placed", () => {
  it("addresses each session by the live terminal labelled with it, whatever its environment last reported", () => {
    const hc = (sessionId: string, environmentId = LOCAL) =>
      sessionOf({ sessionId, projectId: "p1", environmentId, address: "stale/t0" })

    const sessions = [
      hc("here"),
      hc("unplaced", MINI),
      hc("gone"),
      { ...sessionOf({ sessionId: "acp", projectId: "p1" }), address: "t9" },
    ]

    const live = new Map([
      ["here", "t1"],
      ["unplaced", "mini/t3"],
    ])

    expect(placed({ ...ready().state, sessions }, live).sessions.map((s) => [s.session.sessionId, s.address])).toEqual([
      ["here", "t1"],
      ["unplaced", "mini/t3"],
      ["gone", null],
      ["acp", "t9"],
    ])
  })
})

describe("projectsRead", () => {
  it("replaces one machine's projects with updated repository remotes while keeping sessions and other machines", () => {
    const start = ready()
    const base = start.state

    const remoteProject = {
      projectId: "p1",
      directory: "/p",
      archivedAt: null,
      repositories: [{ path: "/p", identity: "github.com/acme/p1" }],
    }

    const withRemote = projectsRead(base, LOCAL, [remoteProject], NOW + 1)

    expect(withRemote.sessions).toBe(base.sessions)
    expect(withRemote.projects.find((p) => p.environmentId === LOCAL)?.project.repositories[0]?.identity).toBe(
      "github.com/acme/p1",
    )
  })
})

describe("archivedTitles", () => {
  it("remembers a session's title when archived and clears it on removal or restart", () => {
    const start = ready().state
    const archived = { ...SESSION("Kiln watch"), state: "archived" }
    const afterArchive = applyEvent(start, event("session.updated", JSON.stringify({ session: archived })), NOW + 1)

    expect(afterArchive.sessions).toEqual([])
    expect(afterArchive.archivedTitles).toEqual({ [`${LOCAL}:s1`]: "Kiln watch" })

    const afterLive = applyEvent(
      afterArchive,
      event("session.updated", JSON.stringify({ session: SESSION("Kiln watch") })),
      NOW + 2,
    )

    expect(afterLive.archivedTitles).toBeUndefined()
  })
})
