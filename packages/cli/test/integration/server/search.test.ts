import { assert, describe, it } from "@effect/vitest"
import { entryOn, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { PI } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import type { HarnessDefinition } from "@vibest/core/plugin/domains"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect } from "effect"

const conversations = new Map<string, ReadonlyArray<T.Message>>()

const READING_PI: HarnessDefinition = {
  ...PI,
  transcript: ({ harnessSessionId }, from) =>
    Effect.sync(() => (conversations.get(harnessSessionId) ?? []).slice(from)),
}

const reading = { harnesses: [READING_PI] }

type Stack = Effect.Success<ReturnType<typeof twoMachines>>["a"]

const archived = (stack: Stack, conversation: string, time: number, text: string) =>
  Effect.gen(function* () {
    const { entryId } = yield* entryOn(stack)

    conversations.set(conversation, [
      {
        id: T.refAt(conversation, 0),
        role: "user",
        metadata: { harness: "pi", time },
        parts: [{ type: "text", text }],
      },
    ])
    yield* stack.db.session.noteConversation(entryId, conversation)
    yield* stack.db.session.archive(entryId)

    return entryId
  })

describe("S96 a search of what was said in sessions", () => {
  it.effect("finds an archived session on each machine, names a machine that is away, and refuses a session", () =>
    Effect.gen(function* () {
      const { net, a, b, asEntry } = yield* twoMachines({ a: reading, b: reading })
      const search = a.raw["server.session"]["experimental.session.search"]({ query: { query: "enospc" } })

      assert.strictEqual((yield* Effect.flip(asEntry(search)))._tag, "Forbidden")

      const onA = yield* archived(a, "c-a", 1, "The build fails:\nError: ENOSPC")
      const onB = yield* archived(b, "c-b", 2, "ENOSPC on the runner")
      const found = yield* until(a.cli(search), (page) => page.data.length === 2)

      assert.deepStrictEqual(
        found.data.map((hit) => [hit.environmentId, hit.sessionId, hit.projectId, hit.messageId, hit.saidBy, hit.text]),
        [
          [b.id, onB, b.project, "c-b:0", "user", "ENOSPC on the runner"],
          [a.id, onA, a.project, "c-a:0", "user", "The build fails:\nError: ENOSPC"],
        ],
      )
      assert.deepStrictEqual(found.unanswered, [])

      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      const alone = yield* until(a.cli(search), (page) => page.unanswered.length === 1)

      assert.deepStrictEqual(
        alone.data.map((hit) => hit.sessionId),
        [onA],
      )
      assert.strictEqual(alone.unanswered[0]!.environmentId, b.id)
      assert.strictEqual(alone.unanswered[0]!.name, "mb")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
