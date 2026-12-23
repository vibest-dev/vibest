import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { type Config, Context, Effect, type FileSystem, type Layer } from "effect"
import type { SqlClient, SqlError } from "effect/sql"

export * as SqliteFile from "./sqlite-file.ts"

export type Interface = (file: string) => Layer.Layer<SqlClient.SqlClient, SqlError.SqlError>

export class Service extends Context.Service<Service, Interface>()("@vibest/plugin-harnesses/SqliteFile") {}

export interface Store {
  readonly harness: string
  readonly file: (source: Harness.TranscriptSource) => Effect.Effect<string, Config.ConfigError>
  readonly changed?: (conversation: string) => Effect.Effect<string | undefined, SqlError.SqlError, SqlClient.SqlClient>
  readonly read: (
    conversation: string,
    from: number,
  ) => Effect.Effect<ReadonlyArray<T.Message> | undefined, SqlError.SqlError, SqlClient.SqlClient>
}

const unreadable = (harness: string, conversation: string): T.Message => ({
  id: T.refAt(conversation, 0),
  role: "assistant",
  metadata: { harness },
  parts: [T.notice("unsupported", `vibest cannot read this ${harness} conversation`)],
})

export const storeTranscript =
  (fs: FileSystem.FileSystem, sqlite: Interface, store: Store): Harness.TranscriptReader =>
  (source, from) => {
    const unread = [unreadable(store.harness, source.harnessSessionId)]

    return Effect.gen(function* () {
      const file = yield* store.file(source)

      if (!(yield* fs.exists(file))) return []

      return (yield* Effect.provide(store.read(source.harnessSessionId, from), sqlite(file))) ?? unread
    }).pipe(Effect.orElseSucceed(() => unread))
  }
