import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { hereIdentity } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import { memorySqlite, memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Plugins } from "@vibest/core/plugin"
import { ProjectStore } from "@vibest/core/project/store"
import { Search } from "@vibest/core/search"
import { SearchIndex } from "@vibest/core/search/search-index"
import { SearchStore } from "@vibest/core/search/store"
import { sessionEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { Environment } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer, Path, Stream } from "effect"

const OLD = "ses_000000000001TestTestTestTe"

const NEW = "ses_000000000002TestTestTestTe"

const conversationOf = (id: string) => ({
  harness: "fake",
  userHome: "/home/u",
  directory: "/work",
  harnessSessionId: id === OLD ? "old" : "new",
})

const message = (id: string, role: T.Message["role"], time: number, parts: Array<T.Part>): T.Message => ({
  id,
  role,
  metadata: { harness: "fake", time },
  parts,
})

const text = (value: string): Array<T.Part> => [{ type: "text", text: value }]

const SWITCH = T.toolCall({
  ref: "new:1",
  toolCallId: "t1",
  toolName: "bash",
  title: "",
  input: { command: "git switch feat/disk" },
})

const steps = new Map<string, ReadonlyArray<ReadonlyArray<T.Message>>>()

const from: Array<number> = []

const index = SearchIndex.layer.pipe(
  Layer.provide([
    SearchStore.layer,
    Layer.succeed(SearchIndex.Records, () => ({
      stamp: ({ userHome, directory, harnessSessionId }) => {
        assert.deepStrictEqual([userHome, directory], ["/home/u", "/work"])
        const record = steps.get(harnessSessionId)

        return Effect.succeed(record && JSON.stringify(record))
      },
      steps: ({ harnessSessionId }, at) => {
        from.push(at)

        return Stream.fromIterable(steps.get(harnessSessionId) ?? []).pipe(
          Stream.map((messages) => messages.filter(({ id }) => Number(id.split(":")[1]) >= at)),
        )
      },
    })),
  ]),
  Layer.provide(Layer.fresh(memorySqlOnly)),
)

const removed: Array<string> = []

const searching = (settings: Partial<Config.Loaded> = {}) =>
  Search.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        index,
        Layer.mock(SessionStore.Service, {
          environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
          newestSessions: Effect.succeed([NEW, OLD]),
          sessionIdentity: (id) => Effect.succeed({ id, ...conversationOf(id) } as never),
          getSession: (id) => Effect.succeed({ id, title: `title of ${id}`, projectId: "prj_a" } as never),
        }),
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

describe("Search", () => {
  it.effect("reads the conversations there are at start and finds a text in any case, the newest session first", () =>
    Effect.gen(function* () {
      steps.set("old", [
        [
          message(
            "old:0",
            "user",
            10,
            text("Why does it fail?\nError: ENOSPC on the runner\nIt passed yesterday\nThanks"),
          ),
          message("old:1", "assistant", 20, text("The disk is 100% full. 磁盘已满")),
        ],
      ])
      steps.set("new", [
        [
          message("new:0", "user", 30, text(sessionEnvelope(OLD, "Look at enospc again"))),
          message("new:1", "assistant", 40, [T.toolResult(SWITCH, { error: "fatal: invalid reference" })]),
        ],
      ])
      const search = yield* Search.Service

      const found = (query: string) =>
        until(search.find(query), ({ unread }) => unread === 0).pipe(
          Effect.map(({ data }) => data.map((hit) => [hit.sessionId, hit.messageId, hit.saidBy, hit.saidAt, hit.text])),
        )

      assert.deepStrictEqual(yield* found("ENOSPC"), [
        [NEW, "new:0", "session", 30, "Look at enospc again"],
        [OLD, "old:0", "user", 10, "Why does it fail?\nError: ENOSPC on the runner\nIt passed yesterday"],
      ])
      const full = [[OLD, "old:1", "agent", 20, "The disk is 100% full. 磁盘已满"]]
      assert.deepStrictEqual(yield* found("磁盘"), full)
      assert.deepStrictEqual(yield* found("100% f"), full)
      const switched = [[NEW, "new:1", "agent", 40, "git switch feat/disk\nfatal: invalid reference"]]
      assert.deepStrictEqual(yield* found("feat/disk"), switched)
      assert.deepStrictEqual(yield* found("invalid reference"), switched)
      assert.deepStrictEqual(yield* found("d%k"), [])
    }).pipe(Effect.provide(searching())),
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
    }).pipe(Effect.provide(searching({ search: false }))),
  )
})

describe("SearchIndex", () => {
  it.effect(
    "a message read in two steps is one message, a changed record is read from the last message on, a rewound one from its start, an unchanged one not at all, and a deleted one leaves the index",
    () =>
      Effect.gen(function* () {
        const service = yield* SearchIndex.Service
        const read = service.read(NEW, conversationOf(NEW))

        const found = Effect.map(service.newest("branch", 50), (hits) => hits.map((hit) => [hit.messageId, hit.text]))
        from.length = 0

        steps.set("new", [
          [message("new:0", "user", 1, text("start")), message("new:1", "assistant", 2, text("one"))],
          [message("new:2", "assistant", 3, text("the branch"))],
        ])
        yield* read
        assert.deepStrictEqual(yield* found, [["new:1", "the branch"]])

        steps.set("new", [
          [message("new:0", "user", 1, text("start")), message("new:1", "assistant", 2, text("one, no more"))],
          [message("new:3", "user", 4, text("which branch?"))],
        ])
        yield* read
        assert.deepStrictEqual(yield* found, [["new:3", "which branch?"]])
        assert.deepStrictEqual(yield* service.newest("the branch", 50), [])
        assert.deepStrictEqual(from, [0, 1])

        steps.set("new", [[message("new:0", "user", 1, text("start")), message("new:4", "user", 5, text("a branch"))]])
        yield* read
        yield* read
        assert.deepStrictEqual(yield* found, [["new:4", "a branch"]])
        assert.deepStrictEqual(from, [0, 1, 3, 0])
        assert.deepStrictEqual(yield* service.known([NEW, OLD]), [NEW])

        steps.delete("new")
        yield* read
        assert.deepStrictEqual(yield* found, [])
        assert.deepStrictEqual(yield* service.known([NEW, OLD]), [])
      }).pipe(Effect.provide(index)),
  )
})
