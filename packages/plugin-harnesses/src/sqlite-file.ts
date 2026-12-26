import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Context, Effect, type Layer } from "effect"
import type { SqlClient, SqlError } from "effect/sql"

export * as SqliteFile from "./sqlite-file.ts"

export type Interface = (file: string) => Layer.Layer<SqlClient.SqlClient, SqlError.SqlError>

export class Service extends Context.Service<Service, Interface>()("@vibest/plugin-harnesses/SqliteFile") {}

type Stored<A> = Effect.Effect<A, SqlError.SqlError, SqlClient.SqlClient>

export interface Store {
  readonly harness: string
  readonly count: number
  readonly before: (conversation: string, place: number, count: number) => Stored<number>
  readonly after: (conversation: string, place: number, count: number) => Stored<number | undefined>
  readonly read: (conversation: string, from: number, to: number) => Stored<ReadonlyArray<T.Read> | undefined>
}

export const versionIn =
  (
    sqlite: Interface,
    version: (conversation: string) => Stored<string | number | undefined>,
  ): Harness.TranscriptReader["version"] =>
  (file, conversation) =>
    version(conversation).pipe(
      Effect.provide(sqlite(file)),
      Effect.orElseSucceed(() => undefined),
    )

export const END = Number.MAX_SAFE_INTEGER

const unreadable = (harness: string, conversation: string): Harness.TranscriptStretch => {
  const notice = T.notice("unsupported", `Vibest cannot read this ${harness} conversation`)

  const stretch: Harness.TranscriptStretch = {
    from: 0,
    ended: true,
    messages: [{ id: T.refAt(conversation, 0), role: "assistant", metadata: { harness }, parts: [notice] }],
    earlier: () => Effect.succeed(stretch),
    later: Effect.suspend(() => Effect.succeed(stretch)),
  }

  return stretch
}

export const openStore =
  (sqlite: Interface, store: Store): Harness.TranscriptReader["open"] =>
  (file, conversation, at = END, isWhole = false) => {
    const stretchOf = (
      from: number,
      to: number,
      count: number,
      messages: ReadonlyArray<T.Read>,
    ): Harness.TranscriptStretch => ({
      from,
      ended: to === END,
      messages,
      earlier: (floor) =>
        read(
          Effect.map(store.before(conversation, from, count), (place) => [Math.max(floor, place), to]),
          count,
        ),
      later: read(
        Effect.map(store.after(conversation, to, count), (place = END) => [from, place]),
        count,
      ),
    })

    const read = (range: Stored<readonly [from: number, to: number]>, count: number) =>
      Effect.flatMap(range, ([from, to]) =>
        Effect.map(
          store.read(conversation, from, to),
          (messages) => messages && stretchOf(from, to, count * 2, messages),
        ),
      ).pipe(
        Effect.provide(sqlite(file)),
        Effect.catch((error) =>
          Effect.as(Effect.logDebug(`a ${store.harness} conversation could not be read`, error), undefined),
        ),
        Effect.map((stretch) => stretch ?? unreadable(store.harness, conversation)),
      )

    return Effect.succeed(stretchOf(at, at, isWhole ? 1 : store.count, []))
  }
