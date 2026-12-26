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

    if (!starts.some((begin) => begin.every((byte, i) => line[i] === byte)))
      lines.push({ ref: T.refAt(key, base + start), text: decoder.decode(line) })

    start = end + 1
  }

  return lines
}

export const readOnce = <A extends object>(read: (text: string) => A) => {
  const known = new WeakMap<T.Line, A>()

  return (line: T.Line) => {
    const value = known.get(line) ?? read(line.text)
    known.set(line, value)

    return value
  }
}

export const sizeOf = (fs: FileSystem.FileSystem) => (file: string) =>
  fs.stat(file).pipe(
    Effect.map(({ size }) => Number(size)),
    Effect.orElseSucceed(() => undefined),
  )

export type Decode = (lines: ReadonlyArray<T.Line>, shown?: string) => ReadonlyArray<T.Read>

interface Lines {
  readonly from: number
  readonly to: number
  readonly ended: boolean
  readonly lines: ReadonlyArray<T.Line>
}

export const openLines =
  (
    fs: FileSystem.FileSystem,
    decode: (
      lines: ReadonlyArray<T.Line>,
      shown: string | undefined,
    ) => Effect.Effect<Pick<Harness.TranscriptStretch, "messages" | "waits">>,
    skipped: ReadonlyArray<string> = [],
  ): Harness.TranscriptReader["open"] =>
  (file, conversation, at) => {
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

    const earlier = (read: Lines, size: number, floor: number): Effect.Effect<Lines> => {
      const start = Math.max(floor, read.from - size)

      return Effect.flatMap(bytesOf(start, read.from - start), (bytes) => {
        const cut = start === floor ? 0 : bytes.subarray(0, -1).indexOf(NEWLINE) + 1

        if (cut === 0 && start !== floor) return earlier(read, size * 2, floor)
        const from = start + cut

        return Effect.succeed({
          ...read,
          from,
          lines: [...linesOf(bytes.subarray(cut), conversation, from, skipped), ...read.lines],
        })
      })
    }

    const later = (read: Lines, size: number): Effect.Effect<Lines> =>
      Effect.flatMap(bytesOf(read.to, size), (bytes) => {
        const whole = bytes.lastIndexOf(NEWLINE) + 1
        const ended = bytes.length < size

        if (whole === 0 && !ended) return later(read, size * 2)
        const lines = [...read.lines, ...linesOf(bytes, conversation, read.to, skipped)]

        return Effect.succeed({ from: read.from, to: read.to + whole, ended, lines })
      })

    const shown = at === undefined ? undefined : T.refAt(conversation, at)

    const stretchFrom = (opened: number, read: Lines): Effect.Effect<Harness.TranscriptStretch> =>
      Effect.map(decode(read.lines, shown), (decoded) => ({
        messages: decoded.messages,
        waits: decoded.waits === true && read.to - opened < LARGEST_READ / 2,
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
