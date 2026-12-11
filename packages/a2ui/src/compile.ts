import { ExpressParser } from "@a2ui/agent"
import { Schema } from "effect"

import { catalog } from "./catalog.ts"

export type Compiled = { readonly messages: ReadonlyArray<Schema.Json> } | { readonly error: string }

const decodeJson = Schema.decodeUnknownSync(Schema.Array(Schema.Json))

const SURFACE = "main"

const isReply = Schema.is(
  Schema.Struct({ event: Schema.Struct({ name: Schema.Literal("reply"), userMessage: Schema.Unknown }) }),
)

const Components = Schema.Struct({
  components: Schema.Array(Schema.Struct({ action: Schema.optionalKey(Schema.Unknown) })),
})

const decodeMessages = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ createSurface: Schema.optionalKey(Components), updateComponents: Schema.optionalKey(Components) }),
  ),
)

const actionsOf = (messages: ReadonlyArray<Schema.Json>) =>
  decodeMessages(messages).flatMap((message) =>
    [message.createSurface, message.updateComponents].flatMap((surface) =>
      (surface?.components ?? []).flatMap((component) => ("action" in component ? [component.action] : [])),
    ),
  )

export const compile = (source: string): Compiled => {
  try {
    const messages = decodeJson(new ExpressParser([catalog], SURFACE, "v1.0").compile(source))

    return actionsOf(messages).every(isReply)
      ? { messages }
      : { error: 'every action must be Event("reply", userMessage=...): the text sent to you as the person\'s answer' }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}
