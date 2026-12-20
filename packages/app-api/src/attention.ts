import type { Attention } from "@vibest/schema/attention"
import { Option, Predicate, Schema } from "effect"

export interface QuickReply {
  readonly label: string
  readonly message: string
  readonly risky: boolean
}

const Component = Schema.Struct({
  id: Schema.String,
  component: Schema.String,
  text: Schema.optionalKey(Schema.Unknown),
  child: Schema.optionalKey(Schema.String),
  action: Schema.optionalKey(Schema.Struct({ event: Schema.Struct({ userMessage: Schema.Unknown }) })),
})

const Surface = Schema.Struct({ components: Schema.Array(Component) })

const decodeMessages = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({ createSurface: Schema.optionalKey(Surface), updateComponents: Schema.optionalKey(Surface) }),
  ),
)

const RISKY_WORDS = /\b(delete|remove|drop|discard|reset|force|merge|publish|release|deploy|stop|archive)\b/i

export const quickReplies = (ui: Attention.Messages): readonly QuickReply[] => {
  const components = Option.match(decodeMessages(ui.messages), {
    onNone: () => [],
    onSome: (messages) =>
      messages.flatMap((m) => [...(m.createSurface?.components ?? []), ...(m.updateComponents?.components ?? [])]),
  })

  const texts = new Map(components.flatMap((c) => (Predicate.isString(c.text) ? [[c.id, c.text] as const] : [])))

  return components.flatMap((c) => {
    const message = c.action?.event.userMessage
    const label = c.child === undefined ? undefined : texts.get(c.child)

    if (c.component !== "Button" || !Predicate.isString(message) || label === undefined) return []

    return [{ label, message, risky: RISKY_WORDS.test(`${label} ${message}`) }]
  })
}
