import { formatDelivery, senderHead, type Taken } from "@vibest/schema/session"

export const STEER_HEADER = "Steer: arrived while you worked."
export const STEER_PREFIX = `${STEER_HEADER}\n\n`

const MORE_WAITING = /^\n\n(\d+ more messages? waits?\.)$/

export type Queued = {
  readonly text: string
  readonly origin: string
  readonly over: string
  readonly taken?: Taken
}

const consumeEntry = (rest: string, entry: Taken["detail"][number]): readonly [string, string] | undefined => {
  if (entry.sender.type === "user")
    return rest.startsWith(entry.text) ? ([entry.text, rest.slice(entry.text.length)] as const) : undefined

  const tag = entry.sender.type === "session" ? "vibest-agent-message" : "vibest-message"
  const open = `<${tag}>\n`
  const close = `<message>\n${entry.text}\n</message>\n</${tag}>`

  if (!rest.startsWith(open)) return undefined
  const end = rest.indexOf(close, open.length)

  if (end === -1) return undefined
  const slice = rest.slice(0, end + close.length)

  return [slice, rest.slice(slice.length)] as const
}

const shownInText = (text: string, entry: Taken["detail"][number]) => {
  if (entry.sender.type !== "user" || entry.text.trim() === "") return false
  const shown = formatDelivery([entry])

  return shown === `${senderHead(entry.sender)}\n${entry.text.trim()}` && text.includes(shown)
}

const lackingContext = (text: string, taken: Taken, steer: boolean): string | undefined => {
  const fallback = () => (text.includes(taken.content.trim()) ? undefined : taken.content)

  if (taken.detail.length === 0) return fallback()

  const hasSteer = steer && taken.content.startsWith(STEER_PREFIX)
  let rest = hasSteer ? taken.content.slice(STEER_PREFIX.length) : taken.content
  const lacking: Array<string> = []

  for (let i = 0; i < taken.detail.length; i++) {
    const entry = taken.detail[i]!
    const consumed = consumeEntry(rest, entry)

    if (consumed === undefined) return fallback()
    const [slice, after] = consumed

    if (!shownInText(text, entry)) lacking.push(slice)

    if (i < taken.detail.length - 1) {
      if (!after.startsWith("\n\n")) return fallback()
      rest = after.slice(2)
    } else {
      rest = after
    }
  }

  let tail: string | undefined

  if (rest !== "") {
    const more = MORE_WAITING.exec(rest)

    if (more === null) return fallback()
    tail = more[1]
  }

  const pieces = [...(hasSteer ? [STEER_HEADER] : []), ...lacking, ...(tail !== undefined ? [tail] : [])]

  return pieces.length === 0 ? undefined : pieces.join("\n\n")
}

export const withDeliveryContext = <Event extends { readonly text: string; readonly context?: ReadonlyArray<string> }>(
  event: Event,
  taken: Taken,
  steer: boolean,
): Event => {
  const extra = lackingContext(event.text, taken, steer)

  return extra === undefined ? event : { ...event, context: [...(event.context ?? []), extra] }
}

export const takeQueued = (queued: Array<Queued>, match: (item: Queued) => boolean): ReadonlyArray<Queued> => {
  const picked = queued.filter(match)

  if (picked.length > 0) queued.splice(0, queued.length, ...queued.filter((item) => !picked.includes(item)))

  return picked
}

export const asUser = (taken: Taken) => taken.detail.every((entry) => entry.written === true)

export const submittedAt = (submitted: ReadonlyArray<Taken>, text: string, fromPlugin: boolean) =>
  submitted.findIndex((item) => formatDelivery(item.detail) === text && (fromPlugin || asUser(item)))
