import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Stream } from "effect"

const NEWLINE = 10

const FIRST_READ = 256 * 1024

const LARGEST_READ = 8 * 1024 * 1024

const nextRead = (read: number) => Math.min(LARGEST_READ, Math.max(FIRST_READ, read))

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
    const isSkipped = starts.some((begin) => begin.every((byte, i) => line[i] === byte))
    const text = isSkipped ? "" : decoder.decode(line)

    if (text.trim() !== "") lines.push({ ref: T.refAt(key, base + start), text })

    start = end + 1
  }

  return lines
}

const EDGE = 2048

export const edgesOf = (text: string) =>
  text.length <= 2 * EDGE ? text : [text.slice(0, EDGE), text.slice(-EDGE)].join("\n")

export const sizeOf = (fs: FileSystem.FileSystem) => (file: string) =>
  fs.stat(file).pipe(
    Effect.map(({ size }) => Number(size)),
    Effect.orElseSucceed(() => undefined),
  )

type Decoded = Pick<Harness.TranscriptStretch, "messages" | "background">

interface Read<Line> {
  readonly from: number
  readonly to: number
  readonly ended: boolean
  readonly lines: ReadonlyArray<Line>
}

export const openLines =
  <Line>(
    fs: FileSystem.FileSystem,
    lineOf: (line: T.Line, isWhole: boolean) => Line,
    decode: (lines: ReadonlyArray<Line>, shown: string | undefined) => Effect.Effect<Decoded>,
    skipped: ReadonlyArray<string> = [],
  ): Harness.TranscriptReader["open"] =>
  (file, conversation, at, isWhole = false) => {
    const bytesOf = (offset: number, size: number) =>
      fs.stream(file, { offset, bytesToRead: size, chunkSize: size }).pipe(
        Stream.runCollect,
        Effect.map((chunks) => {
          const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
          chunks.reduce((end, chunk) => (bytes.set(chunk, end), end + chunk.length), 0)

          return bytes
        }),
        Effect.orElseSucceed(() => new Uint8Array()),
      )

    const linesIn = (bytes: Uint8Array, base: number) =>
      linesOf(bytes, conversation, base, skipped).map((line) => lineOf(line, isWhole))

    const earlier = (read: Read<Line>, size: number, floor: number): Effect.Effect<Read<Line>> => {
      const start = Math.max(floor, read.from - size)

      return Effect.flatMap(bytesOf(start, read.from - start), (bytes) => {
        const cut = start === floor ? 0 : bytes.subarray(0, -1).indexOf(NEWLINE) + 1

        if (cut === 0 && start !== floor) return earlier(read, size * 2, floor)
        const from = start + cut

        return Effect.succeed({ ...read, from, lines: [...linesIn(bytes.subarray(cut), from), ...read.lines] })
      })
    }

    const later = (read: Read<Line>, size: number): Effect.Effect<Read<Line>> =>
      Effect.flatMap(bytesOf(read.to, size), (bytes) => {
        const whole = bytes.lastIndexOf(NEWLINE) + 1
        const ended = bytes.length < size

        if (whole === 0 && !ended) return later(read, size * 2)

        return Effect.succeed({
          from: read.from,
          to: read.to + whole,
          ended,
          lines: [...read.lines, ...linesIn(bytes, read.to)],
        })
      })

    const shown = at === undefined ? undefined : T.refAt(conversation, at)

    const stretchFrom = (opened: number, read: Read<Line>): Effect.Effect<Harness.TranscriptStretch> =>
      Effect.map(decode(read.lines, shown), ({ messages, background = [] }) => ({
        messages,
        background: read.to - opened < LARGEST_READ / 2 ? background : [],
        from: read.from,
        ended: read.ended,
        earlier: (floor) =>
          Effect.flatMap(earlier(read, nextRead(opened - read.from), floor), (more) => stretchFrom(opened, more)),
        later: Effect.flatMap(later(read, nextRead(read.to - opened)), (more) => stretchFrom(opened, more)),
      }))

    const end = Effect.map(sizeOf(fs)(file), (size = 0) => size)

    return Effect.flatMap(at === undefined ? end : Effect.succeed(at), (opened) =>
      stretchFrom(opened, { from: opened, to: opened, ended: at === undefined, lines: [] }),
    )
  }
