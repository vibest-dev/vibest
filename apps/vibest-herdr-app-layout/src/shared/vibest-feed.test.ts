import type { Socket } from "net"

import type { Attention } from "@vibest/schema/attention"
import { PROTOCOL } from "@vibest/schema/version"
import { LOCAL, MINI, environmentOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { environmentPlace, LAYOUT_TOO_OLD, NOT_CONNECTED, REFUSED, VIBEST_TOO_OLD } from "@vibest/state/vibest-model"
import { type Item, RECONNECTING, type Rows, viewOf } from "@vibest/state/watch-state"
import { expect, it } from "vitest"

import { firstStart, type InTheMiddle } from "./first-start.ts"
import { VibestFeed, type FeedHost, type FeedLists, HARNESSES, ISSUES, REPLIES, STATE } from "./vibest-feed.ts"
import { VIEW } from "./view-state-slots.ts"

const NO_ROWS: Rows = { projects: [], sessions: [] }

const NO_LISTS: FeedLists = {
  statuses: [],
  harnesses: [],
  attention: [],
  automations: [],
}

interface FakeContext {
  readonly spawn: (task: (cx: FakeContext) => Promise<void>) => void
  readonly timer: { readonly after: (ms: number, again: (cx: FakeContext) => void) => void }
}

it("reads vibestd's address again after the connection drops and reconnects to its new port", async () => {
  let port = 1000
  const connected: number[] = []
  const retries: Array<(cx: FakeContext) => void> = []

  const dropped: Socket = { write: async () => undefined, read: async () => null, close: () => undefined }

  const host: FeedHost = {
    server: async () => ({ url: `http://127.0.0.1:${port}`, port, token: "t" }),
    connect: async (at) => {
      connected.push(at)

      return dropped
    },
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    rows: async () => NO_ROWS,
    lists: async () => ({ ...NO_LISTS }),
  }

  const cx: FakeContext = {
    spawn: (task) => void task(cx),
    timer: { after: (_ms, again) => void retries.push(again) },
  }

  const feed = new VibestFeed(host)

  feed.start(cx as never)
  await expect.poll(() => retries.length).toBe(1)
  port = 2000
  retries.shift()!(cx)
  await expect.poll(() => retries.length).toBe(1)
  feed.stop()

  expect(connected).toEqual([1000, 2000])
})

it.each([
  { protocol: PROTOCOL + 1, generation: undefined, note: LAYOUT_TOO_OLD },
  { protocol: PROTOCOL - 1, generation: undefined, note: VIBEST_TOO_OLD },
  { protocol: PROTOCOL - 1, generation: 44, note: REFUSED },
])(
  "shares the version of the vibestd that refuses the layout, and says $note",
  async ({ protocol, generation, note }) => {
    const stored = new Map<string, string>()
    const extra = generation === undefined ? "" : `,"generation":${generation}`
    const refusal = `{"_tag":"ProtocolRejected","protocol":${protocol}${extra},"version":"1.2.3"}`

    const frames = [new TextEncoder().encode(`HTTP/1.0 409 Conflict\r\n\r\n${refusal}`)]

    const host: FeedHost = {
      server: async () => ({ url: "http://test", port: 1000, token: "t" }),
      connect: async () => ({
        write: async () => undefined,
        read: async () => frames.shift() ?? null,
        close: () => undefined,
      }),
      inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
      read: (key) => stored.get(key) ?? "",
      write: (key, value) => void stored.set(key, value),
      rows: async () => NO_ROWS,
      lists: async () => NO_LISTS,
    }

    const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined } }
    const feed = new VibestFeed(host)

    feed.start(cx as never)
    await expect.poll(() => feed.state.note).toBe(note)
    feed.stop()
    expect(VIEW.vibestdVersion.parse(host.read(VIEW.vibestdVersion.key))).toBe("1.2.3")
  },
)

const SESSION = (title: string) => sessionOf({ title, sessionId: "s1", address: "t1" }).session

const connected = (id: string) =>
  JSON.stringify({ environmentId: id, type: "server.connected", eventId: "evt_1", createdAt: 1, data: { stream: "s" } })

const stream = (...events: string[]) =>
  new TextEncoder().encode(
    `HTTP/1.0 200 OK\r\ncontent-type: text/event-stream\r\n\r\n${events.map((e) => `data: ${e}\n\n`).join("")}`,
  )

it("uses the inventory owner when a peer connects first and there are no local projects", async () => {
  const reads: [string, boolean][] = []
  const written: string[] = []
  const frames = [stream(connected(MINI), connected(LOCAL))]
  const peer = { ...environmentOf(MINI, "local", "connected"), here: [{ runtime: "hc", visible: true, as: "mini-hc" }] }

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async (text) => void written.push(text),
      read: async () => frames.shift() ?? new Promise(() => undefined),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [peer], guests: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    rows: async () => NO_ROWS,
    lists: async (environmentId, local) => {
      reads.push([environmentId, local])

      return NO_LISTS
    },
  }

  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined } }
  const feed = new VibestFeed(host)
  feed.start(cx as never)
  await expect.poll(() => feed.state.note).toBe("")
  feed.stop()
  expect(reads).toEqual([
    [MINI, false],
    [LOCAL, true],
  ])
  expect(feed.state.localEnvironmentId).toBe(LOCAL)
  expect(feed.state.environments).toEqual([peer])
  expect(written).toEqual([
    "GET /api/event HTTP/1.0\r\nconnection: close\r\nauthorization: Bearer t\r\nvibest-protocol: 75\r\naccept: text/event-stream\r\n\r\n",
  ])
})

it("starts against an empty daemon without consuming machine-keyed actions, tabs or cached sessions", async () => {
  const legacy = new Map([
    [
      "vibest.state",
      JSON.stringify({
        projects: [{ machine: "local" }],
        sessions: [{ machine: "local", session: { sessionId: "ses_1" } }],
        machines: [],
        note: "",
      }),
    ],
    [
      "vibest.project-tabs",
      JSON.stringify({ byProject: { p: { entries: [{ machine: "local", sessionId: "ses_1" }] } } }),
    ],
    [
      "vibest.new-action",
      JSON.stringify({ kind: "agent", projectKey: "p", place: { projectId: "p", machine: "local" }, harness: "pi" }),
    ],
    ["vibest.project-archive-action", JSON.stringify({ kind: "archive-project", projectKey: "p" })],
  ])

  const stored = new Map(legacy)
  const frames = [stream(connected(LOCAL))]

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? new Promise(() => undefined),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: (key) => stored.get(key) ?? "",
    write: (key, value) => {
      stored.set(key, value)
    },
    rows: async () => NO_ROWS,
    lists: async () => ({ ...NO_LISTS }),
  }

  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined } }
  const feed = new VibestFeed(host)

  expect(feed.state.sessions).toEqual([])
  feed.start(cx as never)
  await expect.poll(() => feed.state.note).toBe("")
  feed.stop()
  expect(viewOf(host.read(STATE), "")).toMatchObject({
    localEnvironmentId: LOCAL,
    projects: [],
    sessions: [],
    environments: [],
  })
  expect(VIEW.projectTabs.parse(host.read(VIEW.projectTabs.key))).toEqual({ byProject: {} })

  for (const [key, value] of legacy) expect(stored.get(key)).toBe(value)
})

it("shares the new version of a vibestd that restarted", async () => {
  const stored = new Map<string, string>()
  const retries: Array<(cx: FakeContext) => void> = []
  const drops: Array<() => void> = []
  const versions = ["0.0.5", "0.0.6"]

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => {
      const frames = [stream(connected(LOCAL))]

      return {
        write: async () => undefined,
        read: async () => frames.shift() ?? new Promise<null>((resolve) => void drops.push(() => resolve(null))),
        close: () => undefined,
      }
    },
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: (key) => stored.get(key) ?? "",
    write: (key, value) => void stored.set(key, value),
    rows: async () => NO_ROWS,
    lists: async () => ({ ...NO_LISTS, vibestdVersion: versions.shift() }),
  }

  const cx: FakeContext = {
    spawn: (task) => void task(cx),
    timer: { after: (_ms, again) => void retries.push(again) },
  }

  const version = () => VIEW.vibestdVersion.parse(host.read(VIEW.vibestdVersion.key))
  const feed = new VibestFeed(host)

  feed.start(cx as never)
  await expect.poll(version).toBe("0.0.5")
  await expect.poll(() => drops.length).toBe(1)
  drops.shift()!()
  await expect.poll(() => retries.length).toBe(1)
  retries.shift()!(cx)
  await expect.poll(version).toBe("0.0.6")
  feed.stop()
})

it("does not apply the lists a read of a dropped connection answers after the next connection read its own", async () => {
  const retries: Array<(cx: FakeContext) => void> = []
  const answers: Array<(rows: Rows) => void> = []
  const reads = [[stream(connected(LOCAL)), null], [stream(connected(LOCAL))]]

  const socket = (bytes: Array<Uint8Array | null>): Socket => ({
    write: async () => undefined,
    read: () => (bytes.length > 0 ? Promise.resolve(bytes.shift()!) : new Promise(() => undefined)),
    close: () => undefined,
  })

  const host: FeedHost = {
    server: async () => ({ url: "http://127.0.0.1:1000", port: 1000, token: "t" }),
    connect: async () => socket(reads.shift()!),
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    rows: () => new Promise((resolve) => void answers.push(resolve)),
    lists: async () => NO_LISTS,
  }

  const cx: FakeContext = {
    spawn: (task) => void task(cx),
    timer: { after: (_ms, again) => void retries.push(again) },
  }

  const feed = new VibestFeed(host)
  const rows = (title: string) => ({ ...NO_ROWS, sessions: [SESSION(title)] })

  feed.start(cx as never)
  await expect.poll(() => retries.length).toBe(1)
  retries.shift()!(cx)
  await expect.poll(() => answers.length).toBe(2)
  answers[1]!(rows("new"))
  await expect.poll(() => feed.state.sessions.map((s) => s.session.title)).toEqual(["new"])
  answers[0]!(rows("old"))

  for (let tick = 0; tick < 5; tick += 1) await Promise.resolve()
  feed.stop()

  expect(feed.state.sessions.map((s) => s.session.title)).toEqual(["new"])
})

const ASK: typeof Attention.Info.Encoded = {
  attentionId: "att_000000000001FixtureFixture",
  projectId: "prj_000000000001FixtureFixture",
  sessionId: null,
  issueId: null,
  summary: "pick a or b",
  ui: null,
  createdAt: 1,
  updatedAt: 1,
  resolvedAt: null,
}

const AUTOMATION = {
  automationId: "aut_000000000001FixtureFixture",
  name: "nightly",
  projectId: "prj_000000000001FixtureFixture",
  actor: { type: "user" as const },
  trigger: { type: "every" as const, every: "5 minutes" },
  timeZone: "UTC",
  action: { type: "prompt" as const, prompt: "tick" },
  status: "active" as const,
  runCount: 0,
  failures: 0,
  createdAt: 1,
  updatedAt: 1,
}

const row = (change: Pick<Item, "type" | "data">) =>
  JSON.stringify({ environmentId: LOCAL, eventId: "evt_2", createdAt: 2, ...change })

it("reads attention and automations with the lists, then writes only what a row from the stream changed", async () => {
  const stored = new Map<string, string>()
  const written = new Set<string>()
  const frames = [stream(connected(LOCAL))]
  const later: Uint8Array[] = []
  let more: (bytes: Uint8Array) => void = (bytes) => void later.push(bytes)

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? later.shift() ?? new Promise<Uint8Array>((resolve) => void (more = resolve)),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: (key) => stored.get(key) ?? "",
    write: (key, value) => {
      stored.set(key, value)
      written.add(key)
    },
    rows: async () => ({ ...NO_ROWS, sessions: [SESSION("entry")] }),
    lists: async () => ({ ...NO_LISTS, attention: [ASK], automations: [AUTOMATION] }),
  }

  const attention = () => VIEW.attention.parse(stored.get(VIEW.attention.key) ?? "")
  const automations = () => VIEW.hub.parse(stored.get(VIEW.hub.key) ?? "")?.automations
  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined } }
  const feed = new VibestFeed(host)

  feed.start(cx as never)
  await expect.poll(() => attention().map((a) => a.attentionId)).toEqual([ASK.attentionId])
  expect(automations()).toEqual([{ ...AUTOMATION, environmentId: LOCAL }])
  await expect.poll(() => feed.state.note).toBe("")
  expect(written).toEqual(
    new Set([
      STATE,
      HARNESSES,
      ISSUES,
      REPLIES,
      VIEW.machineKinds.key,
      VIEW.attention.key,
      VIEW.hub.key,
      VIEW.hubCounts.key,
    ]),
  )
  written.clear()

  const working = row({
    type: "session.status",
    data: { status: { environmentId: LOCAL, sessionId: "s1", status: "working", git: null } },
  })

  more(new TextEncoder().encode(`data: ${working}\n\n`))
  await expect.poll(() => feed.state.sessions[0]?.status).toBe("working")
  expect(written).toEqual(new Set([STATE]))
  written.clear()

  const form = {
    id: "req_private_form",
    title: "Private question",
    fields: [],
    metadata: { kind: "question" },
    facts: [],
  } as const

  const created = row({ type: "form.created", data: { sessionId: "s1", form } })
  more(new TextEncoder().encode(`data: ${created}\n\n`))
  const counts = () => VIEW.hubCounts.parse(stored.get(VIEW.hubCounts.key) ?? "").attention
  await expect.poll(counts).toBe(2)
  expect([...stored.values()].join(" ")).not.toContain(form.title)
  expect([...stored.values()].join(" ")).not.toContain(form.id)
  expect(viewOf(host.read(STATE), "").sessions[0].session.needs).toBe("answer")
  expect(written).toEqual(new Set([STATE, VIEW.hub.key, VIEW.hubCounts.key]))
  const cancelled = row({ type: "form.cancelled", data: { sessionId: "s1", formId: form.id } })
  more(new TextEncoder().encode(`data: ${cancelled}\n\n`))
  await expect.poll(counts).toBe(1)

  const permission = {
    id: "req_private_edit",
    title: "Private file",
    action: "edit",
    detail: "private file contents",
    facts: ["private fact"],
    always: "private suggestion",
  }

  const asked = row({ type: "permission.asked", data: { sessionId: "s1", permission } })
  more(new TextEncoder().encode(`data: ${asked}\n\n`))
  await expect.poll(counts).toBe(2)
  expect([...stored.values()].join(" ").toLowerCase()).not.toContain("private")
  const replied = row({ type: "permission.replied", data: { sessionId: "s1", requestId: permission.id } })
  more(new TextEncoder().encode(`data: ${replied}\n\n`))
  await expect.poll(counts).toBe(1)

  more(
    new TextEncoder().encode(
      [
        row({ type: "attention.updated", data: { attention: { ...ASK, updatedAt: 3, resolvedAt: 3 } } }),
        row({ type: "automation.updated", data: { automation: { ...AUTOMATION, status: "paused", updatedAt: 3 } } }),
      ]
        .map((e) => `data: ${e}\n\n`)
        .join(""),
    ),
  )
  await expect.poll(() => automations()?.map((a) => a.status)).toEqual(["paused"])
  expect(attention()).toEqual([])

  more(
    new TextEncoder().encode(
      `data: ${row({ type: "automation.removed", data: { automationId: AUTOMATION.automationId, projectId: AUTOMATION.projectId } })}\n\n`,
    ),
  )
  await expect.poll(automations).toEqual([])
  feed.stop()
})

it("shows the sessions before their status is there, and keeps what an event said meanwhile", async () => {
  const frames = [stream(connected(LOCAL))]
  let more: (bytes: Uint8Array) => void = () => undefined
  let answer: (lists: FeedLists) => void = () => undefined

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? new Promise<Uint8Array>((resolve) => void (more = resolve)),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    rows: async () => ({
      ...NO_ROWS,
      sessions: [SESSION("one"), { ...SESSION("two"), sessionId: "s2" }],
    }),
    lists: () => new Promise((resolve) => void (answer = resolve)),
  }

  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined } }
  const feed = new VibestFeed(host)
  const shown = () => feed.state.sessions.map((s) => [s.session.title, s.status, s.branch])

  const status = (sessionId: string, status: "idle" | "blocked", branch: string) => ({
    environmentId: LOCAL,
    sessionId,
    status,
    git: { type: "known" as const, branch, pushed: true, saved: true, why: "" },
  })

  feed.start(cx as never)
  await expect.poll(shown).toEqual([
    ["one", "unknown", ""],
    ["two", "unknown", ""],
  ])
  expect(feed.state.note).toBe("")

  const newer = row({ type: "session.status", data: { status: status("s1", "blocked", "newer") } })

  more(new TextEncoder().encode(`data: ${newer}\n\n`))
  await expect.poll(() => shown()[0]).toEqual(["one", "blocked", "newer"])

  answer({ ...NO_LISTS, statuses: [status("s1", "idle", "older"), status("s2", "blocked", "main")] })
  await expect.poll(shown).toEqual([
    ["one", "blocked", "newer"],
    ["two", "blocked", "main"],
  ])
  feed.stop()
})

it("tries at once after a lost connection, and brings no page before vibestd stays away past a further try", async () => {
  const retries: Array<(cx: FakeContext) => void> = []
  const waits: number[] = []
  let drop: () => void = () => undefined
  let up = true

  const host: FeedHost = {
    server: async () => (up ? { url: "http://test", port: 1000, token: "t" } : null),
    connect: async () => {
      const frames = [stream(connected(LOCAL))]

      return {
        write: async () => undefined,
        read: async () =>
          frames.shift() ?? new Promise<never>((_, reject) => void (drop = () => reject(new Error("reset")))),
        close: () => undefined,
      }
    },
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    rows: async () => NO_ROWS,
    lists: async () => ({ ...NO_LISTS }),
  }

  const cx: FakeContext = {
    spawn: (task) => void task(cx),
    timer: {
      after: (ms, again) => {
        waits.push(ms)
        retries.push(again)
      },
    },
  }

  const feed = new VibestFeed(host)

  const page = (middle: InTheMiddle) =>
    firstStart({
      note: feed.state.note,
      installed: true,
      talked: true,
      usedBefore: true,
      projects: 1,
      middle,
      hub: false,
      asked: false,
    }).page

  const lose = async () => {
    drop()
    await expect.poll(() => retries.length).toBe(1)
  }

  feed.start(cx as never)
  await expect.poll(() => feed.state.note).toBe("")
  await lose()
  expect([feed.state.note, page("terminal"), page("page")]).toEqual([RECONNECTING, null, null])

  retries.shift()!(cx)
  await expect.poll(() => feed.state.note).toBe("")
  expect([page("page"), page("terminal")]).toEqual([null, null])

  await lose()
  up = false
  retries.shift()!(cx)
  await expect.poll(() => retries.length).toBe(1)
  expect([feed.state.note, page("page")]).toEqual([RECONNECTING, null])

  retries.shift()!(cx)
  await expect.poll(() => feed.state.note).toBe(NOT_CONNECTED)
  expect(waits.slice(0, 3)).toEqual([0, 0, 3000])
  expect(page("page")).toBe("stopped")
  feed.stop()
})

it("asks how another computer is reached again when the window's machines change", async () => {
  const frames = [stream(connected(LOCAL), connected(MINI))]
  const mini = environmentOf(MINI, "mini", "connected")

  const answers = {
    missing: { visible: false },
    ready: { visible: true, as: "mini-hc" },
    cut: { visible: false, as: "mini-hc" },
  }

  let now: keyof typeof answers = "missing"

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? new Promise(() => undefined),
      close: () => undefined,
    }),
    inventory: async () => ({
      environmentId: LOCAL,
      data: [{ ...mini, here: [{ runtime: "hc", ...answers[now] }] }],
      guests: [],
      cursor: {},
    }),
    read: () => "",
    write: () => undefined,
    rows: async () => NO_ROWS,
    lists: async () => NO_LISTS,
  }

  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined } }
  const feed = new VibestFeed(host)
  const machine = () => environmentPlace(feed.state, MINI).machine

  feed.start(cx as never)
  await expect.poll(() => feed.state.note).toBe("")
  expect(machine()).toBeUndefined()

  now = "ready"
  feed.machinesChanged(now)
  await expect.poll(machine).toBe("mini-hc")

  now = "cut"
  feed.machinesChanged(now)
  await expect.poll(machine).toBeUndefined()
  feed.stop()
})

it("re-reads one machine's projects on demand so a newly added remote appears", async () => {
  const frames = [stream(connected(LOCAL))]

  const baseProject: Rows["projects"][number] = {
    projectId: "prj_1",
    directory: "/work/shop",
    archivedAt: null,
    repositories: [{ path: "/work/shop", identity: null }],
  }

  let identity: string | null = null
  let projectReads = 0

  const host: FeedHost = {
    server: async () => ({ url: "http://test", port: 1000, token: "t" }),
    connect: async () => ({
      write: async () => undefined,
      read: async () => frames.shift() ?? new Promise(() => undefined),
      close: () => undefined,
    }),
    inventory: async () => ({ environmentId: LOCAL, data: [], guests: [], cursor: {} }),
    read: () => "",
    write: () => undefined,
    projects: async () => {
      projectReads += 1

      return [{ ...baseProject, repositories: [{ path: "/work/shop", identity }] }]
    },
    rows: async () => ({ projects: [baseProject], sessions: [] }),
    lists: async () => NO_LISTS,
  }

  const cx: FakeContext = { spawn: (task) => void task(cx), timer: { after: () => undefined } }
  const feed = new VibestFeed(host)

  feed.start(cx as never)
  await expect.poll(() => feed.state.projects.length).toBe(1)
  expect(feed.state.projects[0]?.project.repositories[0]?.identity).toBeNull()

  identity = "github.com/elmbookshop/shop"
  feed.readProjects(LOCAL)
  await expect.poll(() => feed.state.projects[0]?.project.repositories[0]?.identity).toBe("github.com/elmbookshop/shop")
  expect(projectReads).toBe(1)
  feed.stop()
})
