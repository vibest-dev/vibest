import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Context, Effect, type Layer } from "effect"
import type { SqlClient, SqlError } from "effect/sql"

export * as SqliteFile from "./sqlite-file.ts"

export type Interface = (file: string) => Layer.Layer<SqlClient.SqlClient, SqlError.SqlError>

export class Service extends Context.Service<Service, Interface>()("@vibest/plugin-harnesses/SqliteFile") {}

export type Read = (
  conversation: string,
  from: number,
) => Effect.Effect<ReadonlyArray<T.Read> | undefined, SqlError.SqlError, SqlClient.SqlClient>

const unreadable = (harness: string, conversation: string): T.Read => ({
  id: T.refAt(conversation, 0),
  role: "assistant",
  metadata: { harness },
  parts: [T.notice("unsupported", `vibest cannot read this ${harness} conversation`)],
})

export const readStore =
  (sqlite: Interface, harness: string, read: Read): Harness.TranscriptReader["read"] =>
  (file, conversation, from) =>
    read(conversation, from).pipe(
      Effect.provide(sqlite(file)),
      Effect.catchCause((cause) =>
        Effect.as(Effect.logDebug(`a ${harness} conversation could not be read`, cause), undefined),
      ),
      Effect.map((messages) => messages ?? [unreadable(harness, conversation)]),
    )
