import type { Transcript } from "./transcript.ts"

type Part = Transcript.Live["parts"][number]

export const WATCHED_MS = 200

export const UNWATCHED_MS = 2000

export const liveText = (
  send: (live: Transcript.Live) => Promise<{ readonly watched: boolean }>,
  after: (ms: number, wake: () => void) => void,
) => {
  let parts: ReadonlyArray<Part> = []
  let sent = parts
  let block = ""
  let sending = false
  let resting = false

  const report = async () => {
    if (sending || parts === sent || (resting && parts.length > 0)) return
    sending = true
    sent = parts
    const { watched } = await send({ parts }).catch(() => ({ watched: false }))
    sending = false
    resting = true
    after(watched ? WATCHED_MS : UNWATCHED_MS, () => {
      resting = false
      next()
    })
    next()
  }

  const next = () => void report().catch(() => undefined)

  const write = (now: ReadonlyArray<Part>) => {
    if (now.length === parts.length && now.every((part, i) => part.text === parts[i]?.text)) return
    parts = now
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
    clear: () => write([]),
  }
}
