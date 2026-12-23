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

const joined = (chunks: ReadonlyArray<Uint8Array>) => {
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
  chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0)

  return bytes
}

export const fileTranscript =
  (
    fs: FileSystem.FileSystem,
    path: (source: Harness.TranscriptSource) => string,
    decode: T.Decode,
  ): Harness.TranscriptReader =>
  (source, from) =>
    fs.stream(path(source), { offset: from }).pipe(
      Stream.runCollect,
      Effect.map((chunks) => decode(linesOf(joined(chunks), source.harnessSessionId, from))),
      Effect.orElseSucceed(() => []),
    )

const STEP = 4_000_000

interface Held {
  readonly at: number
  readonly chunks: ReadonlyArray<Uint8Array>
  readonly size: number
}

export const fileSteps =
  (
    fs: FileSystem.FileSystem,
    path: (source: Harness.TranscriptSource) => string,
    decode: T.Decode,
  ): Harness.TranscriptSteps =>
  (source, from) => {
    const messagesOf = ({ at, chunks }: Held) => decode(linesOf(joined(chunks), source.harnessSessionId, at))

    return fs.stream(path(source), { offset: from }).pipe(
      Stream.mapAccum(
        (): Held => ({ at: from, chunks: [], size: 0 }),
        ({ at, chunks, size }, chunk) => {
          const end = size + chunk.length < STEP ? 0 : chunk.lastIndexOf(NEWLINE) + 1
          const held = { at, chunks: [...chunks, chunk], size: size + chunk.length }

          if (end === 0) return [held, []]
          const rest = chunk.subarray(end)
          const step = { ...held, chunks: [...chunks, chunk.subarray(0, end)] }

          return [{ at: at + size + end, chunks: [rest], size: rest.length }, [messagesOf(step)]]
        },
        { onHalt: (held) => [messagesOf(held)] },
      ),
      Stream.catch(() => Stream.empty),
    )
  }
