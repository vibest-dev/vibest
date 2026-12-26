import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Stream } from "effect"

const NEWLINE = 10

export const refAt = (key: string, offset: number) => `${key}:${offset}`

export const linesOf = (
  bytes: Uint8Array,
  key: string,
  base = 0,
  skipped: ReadonlyArray<string> = [],
): ReadonlyArray<T.Line> => {
  const decoder = new TextDecoder()
  const starts = skipped.map((start) => new TextEncoder().encode(start))
  const lines: Array<T.Line> = []
  let start = 0

  for (let end = bytes.indexOf(NEWLINE); end !== -1; end = bytes.indexOf(NEWLINE, start)) {
    const line = bytes.subarray(start, end)

    if (!starts.some((begin) => begin.every((byte, i) => line[i] === byte)))
      lines.push({ ref: refAt(key, base + start), text: decoder.decode(line) })

    start = end + 1
  }

  return lines
}

export interface TranscriptFile {
  readonly key: string
  readonly path: string
  readonly skipped?: ReadonlyArray<string> | undefined
}

export interface Stretch {
  readonly from: number
  readonly to: number
  readonly ended: boolean
  readonly lines: ReadonlyArray<T.Line>
}

export const stretchAt = (offset: number): Stretch => ({ from: offset, to: offset, ended: false, lines: [] })

const bytesOf = (fs: FileSystem.FileSystem, path: string, offset: number, size: number) =>
  fs.stream(path, { offset, bytesToRead: size, chunkSize: size }).pipe(
    Stream.runCollect,
    Effect.map((chunks) => {
      const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
      chunks.reduce((end, chunk) => (bytes.set(chunk, end), end + chunk.length), 0)

      return bytes
    }),
    Effect.orElseSucceed(() => new Uint8Array()),
  )

export const endOf = (fs: FileSystem.FileSystem, { path }: TranscriptFile): Effect.Effect<Stretch> =>
  fs.stat(path).pipe(
    Effect.map(({ size }) => Number(size)),
    Effect.orElseSucceed(() => 0),
    Effect.map((size) => ({ ...stretchAt(size), ended: true })),
  )

export const earlier = (
  fs: FileSystem.FileSystem,
  file: TranscriptFile,
  stretch: Stretch,
  size: number,
  floor: number,
): Effect.Effect<Stretch> => {
  const start = Math.max(floor, stretch.from - size)

  return Effect.flatMap(bytesOf(fs, file.path, start, stretch.from - start), (bytes) => {
    const cut = start === floor ? 0 : bytes.subarray(0, -1).indexOf(NEWLINE) + 1

    if (cut === 0 && start !== floor) return earlier(fs, file, stretch, size * 2, floor)
    const from = start + cut
    const lines = linesOf(bytes.subarray(cut), file.key, from, file.skipped)

    return Effect.succeed({ ...stretch, from, lines: [...lines, ...stretch.lines] })
  })
}

export const later = (
  fs: FileSystem.FileSystem,
  file: TranscriptFile,
  stretch: Stretch,
  size: number,
): Effect.Effect<Stretch> =>
  Effect.flatMap(bytesOf(fs, file.path, stretch.to, size), (bytes) => {
    const read = bytes.lastIndexOf(NEWLINE) + 1
    const ended = bytes.length < size

    if (read === 0 && !ended) return later(fs, file, stretch, size * 2)
    const lines = [...stretch.lines, ...linesOf(bytes, file.key, stretch.to, file.skipped)]

    return Effect.succeed({ from: stretch.from, to: stretch.to + read, ended, lines })
  })
