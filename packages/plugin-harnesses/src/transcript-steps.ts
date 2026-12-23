import type { Harness } from "@vibest/plugin/builtin"
import { Effect, FileSystem, Stream } from "effect"

import { agyTranscript, agyTranscriptPath } from "./agy-transcript.ts"
import { claudeTranscript, claudeTranscriptPath } from "./claude-transcript.ts"
import { grokStore } from "./grok-transcript.ts"
import { opencodeStore } from "./opencode-transcript.ts"
import { piSessionFile, piTranscript } from "./pi-transcript.ts"
import { SqliteFile } from "./sqlite-file.ts"
import { fileSteps } from "./transcript-file.ts"

export const transcriptSteps = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const sqlite = yield* SqliteFile.Service

  const pi: Harness.TranscriptSteps = (source, from) =>
    Stream.unwrap(
      Effect.map(piSessionFile(fs, source), (file) =>
        file === undefined ? Stream.empty : fileSteps(fs, () => file, piTranscript)(source, from),
      ),
    )

  const stored =
    (store: SqliteFile.Store): Harness.TranscriptSteps =>
    (source, from) =>
      Stream.fromEffect(SqliteFile.storeTranscript(fs, sqlite, store)(source, from))

  return new Map<string, Harness.TranscriptSteps>([
    ["agy", fileSteps(fs, agyTranscriptPath, agyTranscript)],
    ["claude", fileSteps(fs, claudeTranscriptPath, claudeTranscript)],
    ["grok", stored(grokStore)],
    ["opencode", stored(opencodeStore)],
    ["pi", pi],
  ])
})
