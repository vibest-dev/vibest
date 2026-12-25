import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SEND_FILES_LIMIT } from "@vibest/schema/session"
import { Effect } from "effect"

test(
  "the person sees what waits for a session and takes their own message back with its files, also one that failed before a later one arrived, not with those a text quotes",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id, inboxStore } = yield* runWorking(repo)
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]
    const picture = { name: "shot.png", content: new Uint8Array([1, 2, 3]) }
    const other = { name: "Shot.PNG", content: new Uint8Array([4, 5]) }

    yield* user["session.send"]({
      headers: {},
      params: { sessionId: id },
      payload: { text: "What is wrong here?", files: [picture, other] },
    })
    yield* inboxStore.sendOnce(id, "The build finished", { type: "plugin", plugin: "reminder" })

    const [mine, plugins] = yield* inboxStore.pendingInbox(id)
    assert.match(
      mine!.text.replaceAll(`/files/${mine!.id}/`, "/files/own/"),
      /^What is wrong here\?\n\n<attachment>\/.*\/files\/own\/shot\.png<\/attachment>\n<attachment>\/.*\/files\/own\/Shot-2\.PNG<\/attachment>$/,
    )

    yield* user["session.send"]({ headers: {}, params: { sessionId: id }, payload: { text: mine!.text } })
    const quote = (yield* inboxStore.pendingInbox(id))[2]!

    const waiting = Effect.map(
      user["experimental.session.transcript"]({ params: { sessionId: id }, query: {} }),
      (page) =>
        "messages" in page
          ? page.waiting?.map(({ files = [], ...message }) => ({
              ...message,
              files: files.map(({ filename, providerMetadata: { vibest } }) => [filename, vibest.ref, vibest.size]),
            }))
          : undefined,
    )

    assert.deepStrictEqual((yield* waiting)?.slice(-3), [
      {
        messageId: mine!.id,
        text: "What is wrong here?",
        files: [
          ["shot.png", `file:${mine!.id}/shot.png`, 3],
          ["Shot-2.PNG", `file:${mine!.id}/Shot-2.PNG`, 2],
        ],
        delivery: "queue",
      },
      {
        messageId: plugins!.id,
        sender: { type: "plugin", plugin: "reminder" },
        text: "The build finished",
        files: [],
      },
      { messageId: quote.id, text: mine!.text, files: [], delivery: "queue" },
    ])

    const remove = (messageId: number) =>
      user["experimental.session.takeBack"]({ params: { sessionId: id, messageId } })

    assert.deepStrictEqual(yield* remove(quote.id), { text: mine!.text, files: [] })
    yield* inboxStore.setInboxStatus(id, [mine!.id], "failed", "pending", undefined, "the terminal closed")
    const later = (yield* inboxStore.sendOnce(id, "The tests passed", { type: "plugin", plugin: "reminder" }))!.row!
    yield* inboxStore.setInboxStatus(id, [later.id], "delivered", "pending")
    const failed = (yield* waiting)?.find(({ messageId }) => messageId === mine!.id)
    assert.deepInclude(failed, { delivery: "queue", failed: "the terminal closed" })
    assert.deepStrictEqual(yield* remove(mine!.id), {
      text: "What is wrong here?",
      files: [picture, { ...other, name: "Shot-2.PNG" }],
    })
    assert.isTrue((yield* waiting)?.some(({ messageId }) => messageId === plugins!.id))
    assert.isFalse((yield* waiting)?.some(({ messageId }) => [mine!.id, quote.id].includes(messageId)))

    for (const messageId of [mine!.id, plugins!.id])
      assert.strictEqual(failureTag(yield* Effect.exit(remove(messageId))), "MessageNotWaiting")

    const tooLarge = yield* Effect.exit(
      user["session.send"]({
        headers: {},
        params: { sessionId: id },
        payload: { text: "x", files: [{ name: "film.mov", content: new Uint8Array(SEND_FILES_LIMIT + 1) }] },
      }),
    )

    assert.strictEqual(failureTag(tooLarge), "FilesTooLarge")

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
