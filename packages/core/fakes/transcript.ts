import type { Harness } from "@vibest/plugin/builtin"
import type { Transcript as T } from "@vibest/schema/transcript"
import { Effect } from "effect"

const STEP = 4

const placeOf = ({ id }: T.Read) => Number(id.slice(id.lastIndexOf(":") + 1))

export const openMessages =
  (
    messagesIn: (file: string, conversation: string) => ReadonlyArray<T.Read>,
    reads: Array<string> = [],
  ): Harness.TranscriptReader["open"] =>
  (file, conversation, at) =>
    Effect.sync(() => {
      const messages = messagesIn(file, conversation)

      const indexOf = (place: number) => {
        const index = messages.findIndex((message) => placeOf(message) >= place)

        return index === -1 ? messages.length : index
      }

      const read = (first: number, last: number) => messages.slice(first, last).map(({ id }) => reads.push(id))

      const stretchOf = (first: number, last: number, from: number): Harness.TranscriptStretch => ({
        from,
        ended: last >= messages.length,
        messages: messages.slice(first, last),
        earlier: (floor) =>
          Effect.sync(() => {
            const start = Math.max(first - STEP, indexOf(floor), 0)
            read(start, first)

            return stretchOf(start, last, start === indexOf(floor) ? floor : placeOf(messages[start]!))
          }),
        later: Effect.sync(() => {
          read(last, last + STEP)

          return stretchOf(first, last + STEP, from)
        }),
      })

      const opened = at === undefined ? messages.length : indexOf(at)

      return stretchOf(opened, opened, at ?? Number.MAX_SAFE_INTEGER)
    })
