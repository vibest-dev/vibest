import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { PlatformNode } from "@vibest/core/effect/platform"
import { hereIdentity } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import { memorySqlite, memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Plugins } from "@vibest/core/plugin"
import { ProjectStore } from "@vibest/core/project/store"
import { Search } from "@vibest/core/search"
import { SearchStore } from "@vibest/core/search/store"
import { sessionEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Layer } from "effect"

const OLD = "ses_000000000001TestTestTestTe"

const NEW = "ses_000000000002TestTestTestTe"

const message = (id: string, role: T.Message["role"], time: number, ...parts: ReadonlyArray<T.Part>): T.Message => ({
  id,
  role,
  metadata: { harness: "fake", time },
  parts,
})

const text = (value: string): T.Part => ({ type: "text", text: value })

const SWITCH = T.toolCall({
  ref: "new:1",
  toolCallId: "t1",
  toolName: "bash",
  title: "",
  input: { command: "git switch feat/disk" },
})

const conversations = new Map<string, ReadonlyArray<T.Message>>([
  [
    OLD,
    [
      message("old:0", "user", 10, text("Why does it fail?\nError: ENOSPC on the runner\nIt passed yesterday\nThanks")),
      message("old:1", "assistant", 20, text("The disk is full. 磁盘已满")),
    ],
  ],
  [
    NEW,
    [
      message("new:0", "user", 30, text(sessionEnvelope(OLD, "Look at enospc again"))),
      message("new:1", "assistant", 40, T.toolResult(SWITCH, { error: "fatal: invalid reference" })),
    ],
  ],
])

const store = SearchStore.layer.pipe(
  Layer.provide(Layer.succeed(PlatformNode.SearchSqlLayer, Layer.fresh(memorySqlOnly))),
)

const searching = Search.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      store,
      Layer.mock(Transcript.Service, {
        since: (sessionId) => Effect.sync(() => ({ messages: conversations.get(sessionId) ?? [], joined: false })),
      }),
      Layer.mock(SessionStore.Service, {
        newestSessions: Effect.succeed([NEW, OLD]),
        getSession: (id) => Effect.succeed({ id, title: `title of ${id}`, projectId: "prj_a" }) as never,
      }),
      Layer.mock(ProjectStore.Service, { projectDirectory: () => Effect.succeed("/work") }),
      Layer.mock(Plugins.Service, { settled: Effect.succeed(true) }),
      hereIdentity,
      Bus.layer.pipe(Layer.provide(memorySqlite)),
    ),
  ),
)

const found = (query: string) =>
  Effect.gen(function* () {
    const search = yield* Search.Service
    const answer = yield* until(search.find(query), ({ unread }) => unread === 0)

    return answer.data.map((hit) => [hit.sessionId, hit.messageId, hit.saidBy, hit.saidAt, hit.text])
  })

describe("Search", () => {
  it.effect("reads the conversations there are at start and finds a text in any case, the newest session first", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* found("ENOSPC"), [
        [NEW, "new:0", "session", 30, "Look at enospc again"],
        [OLD, "old:0", "user", 10, "Why does it fail?\nError: ENOSPC on the runner\nIt passed yesterday"],
      ])
      assert.deepStrictEqual(yield* found("磁盘"), [[OLD, "old:1", "agent", 20, "The disk is full. 磁盘已满"]])
      assert.deepStrictEqual(yield* found("feat/disk"), [
        [NEW, "new:1", "agent", 40, "git switch feat/disk\nfatal: invalid reference"],
      ])
      assert.deepStrictEqual(yield* found("invalid reference"), [
        [NEW, "new:1", "agent", 40, "git switch feat/disk\nfatal: invalid reference"],
      ])
      assert.deepStrictEqual(yield* found("never said"), [])
    }).pipe(Effect.provide(searching)),
  )

  it.effect(
    "a session's newest messages take the place of the ones from the given message on, and of all of them",
    () =>
      Effect.gen(function* () {
        const index = yield* SearchStore.Service

        const said = (messageId: string, saidAt: number, value: string) =>
          ({ messageId, saidBy: "user", saidAt, text: value }) as const

        const texts = Effect.map(index.newest("branch", 50), (rows) => rows.map((row) => row.text))

        yield* index.replace(OLD, 0, [said("a", 1, "branch one"), said("b", 2, "branch two")])
        yield* index.replace(NEW, 0, [said("c", 3, `the "branch" 100%`)])
        assert.deepStrictEqual(yield* texts, [`the "branch" 100%`, "branch two"])
        assert.strictEqual((yield* index.newest(`"branch" 100%`, 50)).length, 1)

        const last = yield* index.last(OLD)
        assert.strictEqual(last?.messageId, "b")
        yield* index.replace(OLD, last!.id, [said("b", 2, "branch two, longer"), said("d", 4, "no more")])
        assert.deepStrictEqual(yield* texts, [`the "branch" 100%`, "branch two, longer"])

        yield* index.replace(NEW, 0, [])
        assert.deepStrictEqual(yield* texts, ["branch two, longer"])
        assert.deepStrictEqual(yield* index.sessions, [OLD])
      }).pipe(Effect.provide(store)),
  )
})
