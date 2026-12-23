import type { Harness } from "@vibest/plugin/builtin"
import { Effect, FileSystem, Stream } from "effect"

import { agyTranscript, agyTranscriptPath } from "./agy-transcript.ts"
import { claudeTranscript, claudeTranscriptPath } from "./claude-transcript.ts"
import { grokStore } from "./grok-transcript.ts"
import { opencodeStore } from "./opencode-transcript.ts"
import { piSessionFile, piTranscript } from "./pi-transcript.ts"
import { SqliteFile } from "./sqlite-file.ts"
import { fileRecord, fileStamp } from "./transcript-file.ts"

export const transcriptRecords = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const sqlite = yield* SqliteFile.Service

  const storeRecord = (store: SqliteFile.Store): Harness.TranscriptRecord => ({
    stamp: (source) =>
      store.file(source).pipe(
        Effect.flatMap((file) => Effect.all([fileStamp(fs, file), fileStamp(fs, `${file}-wal`)])),
        Effect.map(([own, log]) => own && `${own} ${log}`),
        Effect.orElseSucceed(() => undefined),
      ),
    steps: (source, from) => Stream.fromEffect(SqliteFile.storeTranscript(fs, sqlite, store)(source, from)),
  })

  return new Map<string, Harness.TranscriptRecord>([
    ["agy", fileRecord(fs, (source) => Effect.succeed(agyTranscriptPath(source)), agyTranscript)],
    ["claude", fileRecord(fs, (source) => Effect.succeed(claudeTranscriptPath(source)), claudeTranscript)],
    ["grok", storeRecord(grokStore)],
    ["opencode", storeRecord(opencodeStore)],
    ["pi", fileRecord(fs, (source) => piSessionFile(fs, source), piTranscript)],
  ])
})
