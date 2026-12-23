import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Effect } from "effect"

test(
  "the person lists what waits for a session and takes their own message back with its files, not with those a text quotes",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id, inboxStore } = yield* runWorking(repo)
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]
    const picture = { name: "shot.png", content: new Uint8Array([1, 2, 3]) }

    yield* user["session.send"]({
      headers: {},
      params: { sessionId: id },
      payload: { text: "What is wrong here?", files: [picture, picture] },
    })
    yield* inboxStore.sendOnce(id, "The build finished", { type: "plugin", plugin: "reminder" })

    const [mine, plugins] = yield* inboxStore.pendingInbox(id)
    assert.match(
      mine!.text.replaceAll(`/files/${mine!.id}/`, "/files/own/"),
      /^What is wrong here\?\n\n<attachment>\/.*\/files\/own\/shot\.png<\/attachment>\n<attachment>\/.*\/files\/own\/shot-2\.png<\/attachment>$/,
    )

    yield* user["session.send"]({ headers: {}, params: { sessionId: id }, payload: { text: mine!.text } })
    const quote = (yield* inboxStore.pendingInbox(id))[2]!
    const { data } = yield* user["experimental.session.queue"]({ params: { sessionId: id } })
    assert.deepStrictEqual(data, [
      {
        messageId: mine!.id,
        text: "What is wrong here?",
        files: ["shot.png", "shot-2.png"],
        delivery: "queue",
      },
      {
        messageId: plugins!.id,
        sender: { type: "plugin", plugin: "reminder" },
        text: "The build finished",
        files: [],
        delivery: "queue",
      },
      { messageId: quote.id, text: mine!.text, files: [], delivery: "queue" },
    ])

    const remove = (messageId: number) =>
      user["experimental.session.takeBack"]({ params: { sessionId: id, messageId } })

    assert.deepStrictEqual(yield* remove(quote.id), { text: mine!.text, files: [] })
    assert.deepStrictEqual(yield* remove(mine!.id), {
      text: "What is wrong here?",
      files: [picture, { ...picture, name: "shot-2.png" }],
    })
    assert.deepStrictEqual(
      (yield* inboxStore.pendingInbox(id)).map((r) => r.id),
      [plugins!.id],
    )

    for (const messageId of [mine!.id, plugins!.id])
      assert.strictEqual(failureTag(yield* Effect.exit(remove(messageId))), "MessageNotQueued")

    const agent = (yield* asSession(api, id))["server.session"]
    assert.strictEqual(
      failureTag(
        yield* Effect.exit(
          agent["session.send"]({ headers: {}, params: { sessionId: id }, payload: { text: "x", files: [picture] } }),
        ),
      ),
      "Forbidden",
    )
  }),
)
