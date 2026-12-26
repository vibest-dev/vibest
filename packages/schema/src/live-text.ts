import type { Transcript } from "./transcript.ts"

type Part = Transcript.Live["parts"][number]

export const WATCHED_MS = 200

export const RETRY_MS = 2000

const NONE: ReadonlyArray<Part> = []

export const liveText = (
  send: (live: Transcript.Live) => Promise<{ readonly watched: boolean }>,
  after: (ms: number, wake: () => void) => void,
) => {
  let parts = NONE
  let sent = NONE
  let block = ""
  let watched = false
  let sending = false
  let resting = false

  const report = async () => {
    if (sending || parts === sent || (resting && parts !== NONE)) return
    const waited = !watched
    sending = true
    sent = waited ? NONE : parts
    watched = await send({ parts: sent }).then(
      (answer) => answer.watched,
      () => false,
    )
    sending = false

    if (!watched) sent = NONE

    if (!waited || !watched) {
      resting = true
      after(watched ? WATCHED_MS : RETRY_MS, () => {
        resting = false
        next()
      })
    }

    next()
  }

  const next = () => void report().catch(() => undefined)

  const write = (now: ReadonlyArray<Part>) => {
    if (now.length === parts.length && now.every((part, i) => part.text === parts[i]?.text)) return
    parts = now.length === 0 ? NONE : now
    next()
  }

  return {
    write,
    add: (type: Part["type"], index: number, text = "") => {
      const last = parts.at(-1)
      const same = block === `${type}:${index}`
      block = `${type}:${index}`
      write(
        last !== undefined && same
          ? [...parts.slice(0, -1), { type, text: last.text + text }]
          : [...parts, { type, text }],
      )
    },
    clear: () => write(NONE),
  }
}
