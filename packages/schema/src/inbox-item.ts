import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { Delivery, InboxActor } from "./session.ts"

export * as InboxItem from "./inbox-item.ts"

const file = { name: Schema.String, mediaType: Schema.String, size: Schema.Int }

const item = <Files extends Schema.Top>(files: Files) =>
  Schema.Struct({
    id: Schema.Int.annotate({ description: "Its number, the messageId of the session.inbox events" }),
    type: Schema.Literal("user"),
    payload: Schema.Struct({ text: Schema.String, files }),
    delivery: Delivery.annotate({ description: "queue waits for the end of the turn, steer for the next step" }),
    sender: InboxActor,
    failed: Schema.optionalKey(Schema.String).annotate({ description: "Why it was not delivered" }),
    time: Schema.Struct({ created: Schema.Int }),
  })

export const Info = item(Schema.Array(Schema.Struct(file))).annotate({ identifier: "SessionInboxItem" })

export type Info = typeof Info.Type

export const Cancelled = item(
  Schema.Array(Schema.Struct({ ...file, content: Schema.Uint8ArrayFromBase64 })).annotate({
    description: "With their content, in the form session.send takes",
  }),
).annotate({ identifier: "SessionInboxItemCancelled" })

export type Cancelled = typeof Cancelled.Type

export const CancelledAnswer = Schema.Struct({ data: Cancelled }).annotate({
  identifier: "SessionInboxCancelledAnswer",
})

export const UpdateInput = Schema.Struct({
  delivery: Delivery.annotate({
    description:
      "steer sends it now: the agent gets it at its next step, and is interrupted for it when its harness takes nothing mid-turn",
  }),
}).annotate({ identifier: "SessionInboxUpdateInput" })

export type UpdateInput = typeof UpdateInput.Type

export class InboxItemNotWaiting extends GuidedError<InboxItemNotWaiting>()(
  "InboxItemNotWaiting",
  { sessionId: Schema.String, inboxId: Schema.Int },
  409,
  (e) => ({
    message: `message ${e.inboxId} does not wait for ${e.sessionId}`,
    action: "List the session's inbox again; nothing was changed.",
    actionBy: "user",
  }),
) {}
