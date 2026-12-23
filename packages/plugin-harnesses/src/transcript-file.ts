import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Stream } from "effect"

const NEWLINE = 10

export const linesOf = (bytes: Uint8Array, key: string, base = 0): ReadonlyArray<T.Line> => {
  const decoder = new TextDecoder()
  const lines: Array<T.Line> = []
  let start = 0

  for (let i = 0; i < bytes.length; i++)
    if (bytes[i] === NEWLINE) {
      lines.push({ ref: T.refAt(key, base + start), text: decoder.decode(bytes.subarray(start, i)) })
      start = i + 1
    }

  return lines
}

export const fileTranscript =
  (
    fs: FileSystem.FileSystem,
    path: (source: Harness.TranscriptSource) => string,
    decode: T.Decode,
    remembered?: RegExp,
  ): Harness.TranscriptReader =>
  (source, from) => {
    const start = remembered === undefined ? from : 0
    const key = source.harnessSessionId

    return fs.stream(path(source), { offset: start }).pipe(
      Stream.runCollect,
      Effect.map((chunks) => {
        const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
        chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0)

        const earlier = linesOf(bytes.subarray(0, from - start), key).filter(({ text }) => remembered?.test(text))

        return decode(linesOf(bytes.subarray(from - start), key, from), earlier)
      }),
      Effect.orElseSucceed(() => []),
    )
  }
