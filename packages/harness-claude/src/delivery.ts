import type { Taken } from "@vibest/schema/session"

export const STEER_PREFIX = "Steer: arrived while you worked.\n\n"

export type Queued = {
  readonly text: string
  readonly origin: string
  readonly over: string
  readonly taken?: Taken
}

export const withDeliveryContext = <Event extends { readonly text: string; readonly context?: ReadonlyArray<string> }>(
  event: Event,
  content: string,
  steer: boolean,
): Event => {
  const body = steer && content.startsWith(STEER_PREFIX) ? content.slice(STEER_PREFIX.length) : content

  return event.text.includes(body.trim()) ? event : { ...event, context: [...(event.context ?? []), content] }
}

export const takeQueued = (queued: Array<Queued>, match: (item: Queued) => boolean): ReadonlyArray<Queued> => {
  const picked = queued.filter(match)

  if (picked.length > 0) queued.splice(0, queued.length, ...queued.filter((item) => !picked.includes(item)))

  return picked
}
