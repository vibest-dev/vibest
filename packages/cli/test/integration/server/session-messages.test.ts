import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SEND_FILES_LIMIT } from "@vibest/schema/session"
import { Effect } from "effect"

test(
  "the person sees what waits for a session and cancels their own message, which answers it with its files, also one that failed before a later one arrived, not with those a text quotes",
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
      user["experimental.session.inbox.list"]({ params: { sessionId: id } }),
      ({ data }) => data,
    )

    const item = (row: { readonly id: number; readonly enqueuedAt: number }) => ({
      id: row.id,
      type: "user" as const,
      delivery: "queue" as const,
      sender: { type: "user" as const },
      time: { created: row.enqueuedAt },
    })

    assert.deepStrictEqual((yield* waiting).slice(-3), [
      {
        ...item(mine!),
        payload: {
          text: "What is wrong here?",
          files: [
            { name: "shot.png", mediaType: "image/png", size: 3 },
            { name: "Shot-2.PNG", mediaType: "image/png", size: 2 },
          ],
        },
      },
      {
        ...item(plugins!),
        sender: { type: "plugin", plugin: "reminder" },
        payload: { text: "The build finished", files: [] },
      },
      { ...item(quote), payload: { text: mine!.text, files: [] } },
    ])

    const remove = (inboxId: number) =>
      user["experimental.session.inbox.cancel"]({ params: { sessionId: id, inboxId } })

    assert.deepStrictEqual((yield* remove(quote.id)).data.payload, { text: mine!.text, files: [] })
    yield* inboxStore.setInboxStatus(id, [mine!.id], "failed", "pending", undefined, "the terminal closed")
    const later = (yield* inboxStore.sendOnce(id, "The tests passed", { type: "plugin", plugin: "reminder" }))!.row!
    yield* inboxStore.setInboxStatus(id, [later.id], "delivered", "pending")
    const failed = (yield* waiting).find((each) => each.id === mine!.id)
    assert.deepInclude(failed, { delivery: "queue", failed: "the terminal closed" })
    assert.deepStrictEqual((yield* remove(mine!.id)).data.payload, {
      text: "What is wrong here?",
      files: [
        { ...picture, mediaType: "image/png", size: 3 },
        { ...other, name: "Shot-2.PNG", mediaType: "image/png", size: 2 },
      ],
    })
    const left = (yield* waiting).map((each) => each.id)
    assert.include(left, plugins!.id)
    assert.notIncludeMembers(left, [mine!.id, quote.id])
    assert.strictEqual(failureTag(yield* Effect.exit(remove(mine!.id))), "InboxItemNotWaiting")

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
