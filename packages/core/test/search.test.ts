import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { hereIdentity } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import { memorySqlite, memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { Plugins } from "@vibest/core/plugin"
import { ProjectStore } from "@vibest/core/project/store"
import { Search } from "@vibest/core/search"
import { SearchIndex } from "@vibest/core/search/search-index"
import { SearchStore } from "@vibest/core/search/store"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { withTask } from "@vibest/core/session/system-prompt"
import { Environment } from "@vibest/schema/environment"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { formatDelivery, type InboxRow } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect"

const HERE = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")

const OLD = SessionId.make("ses_000000000001TestTestTestTe")

const NEW = SessionId.make("ses_000000000002TestTestTestTe")

const conversations = new Map<string, string>([
  [OLD, "old"],
  [NEW, "new"],
])

const currentOf = (sessionId: string) => ({
  sessionId,
  conversation: {
    harness: "fake",
    userHome: "/home/u",
    directory: "/work",
    harnessSessionId: conversations.get(sessionId)!,
  },
})

const message = (id: string, role: T.Message["role"], time: number, ...parts: ReadonlyArray<T.Part>): T.Message => ({
  id,
  role,
  metadata: { harness: "fake", time },
  parts: [...parts],
})

const text = (value: string): T.Part => ({ type: "text", text: value })

const SWITCH = T.toolCall({
  ref: "new:1",
  toolCallId: "t1",
  toolName: "bash",
  kind: "command",
  title: "",
  input: { command: "git switch feat/disk" },
})

const records = new Map<string, ReadonlyArray<T.Message>>()

const unreadable = new Set<string>()

const from: Array<number> = []

const index = SearchIndex.layer.pipe(
  Layer.provide([
    SearchStore.layer,
    Layer.succeed(SearchIndex.Records, () => ({
      stamp: ({ harnessSessionId }) =>
        Effect.sync(() => {
          const record = records.get(harnessSessionId)

          return record && JSON.stringify(record)
        }),
      said: ({ harnessSessionId }, at) =>
        Effect.suspend(() => {
          if (unreadable.has(harnessSessionId)) return Effect.die(new Error("no such permission"))
          from.push(at)

          return Effect.succeed(
            (records.get(harnessSessionId) ?? []).filter(({ id }) => Number(id.split(":")[1]) >= at),
          )
        }),
    })),
  ]),
  Layer.provide(Layer.fresh(memorySqlOnly)),
)

const removed: Array<string> = []

const handed: Array<InboxRow & { readonly handoff: boolean }> = []

const delivered = (sender: InboxRow["sender"], said: string, handoff = false) => {
  const row = {
    id: handed.length + 1,
    sender,
    recipient: NEW,
    text: said,
    status: "delivered",
    delivery: "queue",
  } as const

  handed.push({ ...row, handoff })

  return row
}

const searching = (searchIndex: Layer.Layer<SearchIndex.Service, unknown>, settings: Partial<Config.Loaded> = {}) =>
  Search.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        searchIndex,
        Layer.mock(SessionStore.Service, {
          environmentId: HERE,
          newestSessions: Effect.succeed([NEW, OLD]),
          sessionIdentity: (id) => Effect.succeed({ id, ...currentOf(id).conversation } as never),
          getSession: (id) => Effect.succeed({ id, title: `title of ${id}`, projectId: "prj_a" } as never),
          executionsSince: (id) =>
            Effect.succeed(
              id === NEW ? [{ executionId: 1, allocatedAt: 30, endedAt: 60, outcome: "completed", failure: null }] : [],
            ),
        }),
        Layer.mock(InboxStore.Service, { handedIn: () => Effect.succeed(handed) }),
        Layer.mock(ProjectStore.Service, { projectDirectory: () => Effect.succeed("/work") }),
        Layer.mock(Plugins.Service, { settled: Effect.succeed(true) }),
        hereIdentity,
        Config.testLayer(settings),
        Bus.layer.pipe(Layer.provide(memorySqlite)),
        Layer.effect(Layout, Layout.make("/home/u/.vibest")).pipe(Layer.provide(Path.layer)),
        FileSystem.layerNoop({ remove: (path) => Effect.sync(() => void removed.push(path)) }),
        ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home/u" })),
      ),
    ),
  )

const found = (query: string) =>
  Effect.flatMap(Search.Service, (search) => search.find(query)).pipe(
    Effect.map(({ data }) => data.map((hit) => [hit.sessionId, hit.messageId, hit.saidBy, hit.saidAt, hit.text])),
  )

const readUntil = (left: number) =>
  Effect.flatMap(Search.Service, (search) => until(search.find("nothing says this"), ({ unread }) => unread === left))

describe("Search", () => {
  it.effect("reads the conversations there are at start and finds a text in any case, the newest session first", () =>
    Effect.gen(function* () {
      records.set("old", [
        message(
          "old:0",
          "user",
          10,
          text("Why does it fail?\nError: ENOSPC on the runner\nIt passed yesterday\nThanks"),
        ),
        message("old:1", "assistant", 20, text("The disk is 100% full. 磁盘已满")),
      ])
      records.set("new", [
        message("new:0", "user", 30, text("Look at enospc again")),
        message("new:1", "assistant", 40, T.toolResult(SWITCH, { error: "fatal: invalid reference" })),
      ])
      yield* readUntil(0)

      assert.deepStrictEqual(yield* found("ENOSPC"), [
        [NEW, "new:0", "user", 30, "Look at enospc again"],
        [OLD, "old:0", "user", 10, "Why does it fail?\nError: ENOSPC on the runner\nIt passed yesterday"],
      ])
      const full = [[OLD, "old:1", "agent", 20, "The disk is 100% full. 磁盘已满"]]
      assert.deepStrictEqual(yield* found("磁盘"), full)
      assert.deepStrictEqual(yield* found("100% f"), full)
      const switched = [[NEW, "new:1", "agent", 40, "git switch feat/disk\nfatal: invalid reference"]]
      assert.deepStrictEqual(yield* found("feat/disk"), switched)
      assert.deepStrictEqual(yield* found("invalid reference"), switched)
      assert.deepStrictEqual(yield* found("d%k"), [])
    }).pipe(Effect.provide(searching(index))),
  )

  it.effect(
    "finds a delivered message by the text that was sent and with its sender; Vibest's system text and the history a handoff copies are not searched",
    () =>
      Effect.gen(function* () {
        handed.length = 0

        const sent = delivered(
          { type: "session", environmentId: HERE, sessionId: OLD },
          "Look at this\nthe disk is full",
        )

        const handoff = withTask("<vibest>\nthe disk\n</vibest>", noticeEnvelope("Handed over: the disk"))
        delivered({ type: "vibest" }, noticeEnvelope("Handed over: the disk"), true)

        records.set("old", [message("old:0", "user", 10, text(withTask("<vibest>\nthe disk\n</vibest>", "Clean up")))])

        records.set("new", [
          message("new:0", "user", 30, text(handoff)),
          message("new:1", "user", 40, text(formatDelivery([sent]))),
        ])
        yield* readUntil(0)

        assert.deepStrictEqual(yield* found("the disk"), [
          [NEW, "new:1", "session", 40, "Look at this\nthe disk is full"],
        ])
        assert.deepStrictEqual(yield* found("clean up"), [[OLD, "old:0", "user", 10, "Clean up"]])
      }).pipe(Effect.provide(searching(index)), Effect.ensuring(Effect.sync(() => (handed.length = 0)))),
  )

  it.effect("leaves out a session that began another conversation since, and reads that one", () =>
    Effect.gen(function* () {
      records.set("old", [message("old:0", "user", 10, text("the disk"))])
      records.set("new", [message("new:0", "user", 30, text("the disk"))])
      records.set("cleared", [message("cleared:0", "user", 50, text("the network"))])
      yield* readUntil(0)

      conversations.set(NEW, "cleared")
      assert.deepStrictEqual(yield* found("the disk"), [[OLD, "old:0", "user", 10, "the disk"]])
      assert.deepStrictEqual(yield* until(found("the network"), (hits) => hits.length > 0), [
        [NEW, "cleared:0", "user", 50, "the network"],
      ])
    }).pipe(Effect.provide(searching(index)), Effect.ensuring(Effect.sync(() => conversations.set(NEW, "new")))),
  )

  it.effect("a conversation that cannot be read stays counted, and the others are read", () =>
    Effect.gen(function* () {
      records.set("old", [message("old:0", "user", 10, text("the disk"))])
      records.set("new", [message("new:0", "user", 30, text("the disk"))])
      unreadable.add("new")
      yield* readUntil(1)

      assert.deepStrictEqual(yield* found("the disk"), [[OLD, "old:0", "user", 10, "the disk"]])
    }).pipe(Effect.provide(searching(index)), Effect.ensuring(Effect.sync(() => unreadable.clear()))),
  )

  it.effect("says so when the search does not work", () =>
    Effect.gen(function* () {
      const { data, unanswered } = yield* (yield* Search.Service).find("ENOSPC")

      assert.deepStrictEqual(data, [])
      assert.match(unanswered[0]!.message, /the search does not work on test-host/)
    }).pipe(
      Effect.provide(
        searching(
          Layer.mock(SearchIndex.Service, {
            known: () => Effect.die(new Error("no worker")),
            newest: () => Effect.die(new Error("no worker")),
          }),
        ),
      ),
    ),
  )

  it.effect("switched off, it removes the copy, reads nothing and says so", () =>
    Effect.gen(function* () {
      from.length = 0
      const { data, unanswered } = yield* (yield* Search.Service).find("ENOSPC")

      assert.deepStrictEqual(data, [])
      assert.match(unanswered[0]!.message, /switched off in \/home\/u\/\.vibest\/vibest\.json/)
      assert.deepStrictEqual(
        removed,
        ["", "-wal", "-shm"].map((suffix) => `/home/u/.vibest/search.db${suffix}`),
      )
      assert.deepStrictEqual(from, [])
    }).pipe(Effect.provide(searching(index, { search: false }))),
  )
})

describe("SearchIndex", () => {
  it.effect(
    "a changed record is read from the start of the last turn on, a rewound one from its start, an unchanged one not at all, and a deleted one leaves the index",
    () =>
      Effect.gen(function* () {
        const service = yield* SearchIndex.Service
        const current = currentOf(NEW)

        const read = Effect.gen(function* () {
          let since = yield* service.read(current)

          while (since !== undefined) since = yield* service.read(current, { since, executions: [], handed: [] })
        })

        const hits = Effect.map(service.newest("branch", 50), (all) => all.map((hit) => [hit.messageId, hit.text]))
        const start = message("new:0", "user", 1, text("start"))
        from.length = 0

        records.set("new", [start, message("new:1", "assistant", 2, text("the branch"))])
        yield* read
        assert.deepStrictEqual(yield* hits, [["new:1", "the branch"]])

        records.set("new", [
          start,
          message("new:1", "assistant", 2, text("one, no more")),
          message("new:3", "user", 4, text("which branch?")),
        ])
        assert.deepStrictEqual(yield* service.copies([current, currentOf(OLD)]), ["behind", "gone"])
        yield* read
        assert.deepStrictEqual(yield* hits, [["new:3", "which branch?"]])
        assert.deepStrictEqual(from, [0, 1])

        records.set("new", [start, message("new:4", "user", 5, text("a branch"))])
        yield* read
        yield* read
        assert.deepStrictEqual(yield* hits, [["new:4", "a branch"]])
        assert.deepStrictEqual(from, [0, 1, 3, 0])
        assert.deepStrictEqual(yield* service.copies([current]), ["same"])
        assert.deepStrictEqual(yield* service.newest("branch", 50, [OLD]), [])
        assert.deepStrictEqual(yield* service.known([NEW, OLD]), [NEW])

        records.delete("new")
        yield* read
        assert.deepStrictEqual(yield* hits, [])
        assert.deepStrictEqual(yield* service.known([NEW, OLD]), [])
      }).pipe(Effect.provide(index)),
  )
})
