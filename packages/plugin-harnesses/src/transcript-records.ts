import { type Harness, paced } from "@vibest/plugin/builtin"
import { Effect, FileSystem } from "effect"

import { agyTranscript, agyTranscriptPath } from "./agy-transcript.ts"
import { claudeTranscript, claudeTranscriptPath } from "./claude-transcript.ts"
import { grokStore } from "./grok-transcript.ts"
import { opencodeStore } from "./opencode-transcript.ts"
import { piSessionFile, piTranscript } from "./pi-transcript.ts"
import type { Unsaid } from "./said-line.ts"
import { SqliteFile } from "./sqlite-file.ts"
import { fileRecord, fileStamp } from "./transcript-file.ts"

export const agyUnsaid: Unsaid = ({ type, status, exit_code = 0 }) =>
  type === "SYSTEM_MESSAGE" || (type === "GENERIC" && status !== "ERROR" && exit_code === 0)

export const claudeUnsaid: Unsaid = ({ type, is_error }) => type === "tool_result" && is_error !== true

export const piUnsaid: Unsaid = ({ role, isError, exitCode }) =>
  (role === "toolResult" && isError !== true) || (role === "bashExecution" && exitCode === 0)

export const transcriptRecords = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const sqlite = yield* SqliteFile.Service

  const storeRecord = ({ file, changed, read }: SqliteFile.Store): Harness.TranscriptRecord => ({
    stamp: (source) =>
      Effect.gen(function* () {
        const path = yield* file(source)
        const [own, log] = yield* Effect.all([fileStamp(fs, path), fileStamp(fs, `${path}-wal`)])

        if (own === undefined) return undefined
        const whole = `${own} ${log}`

        return changed === undefined
          ? whole
          : yield* changed(source.harnessSessionId).pipe(
              Effect.provide(sqlite(path)),
              Effect.orElseSucceed(() => whole),
            )
      }).pipe(Effect.orElseSucceed(() => undefined)),
    said: (source, from) =>
      file(source).pipe(
        Effect.flatMap((path) => Effect.provide(read(source.harnessSessionId, from), sqlite(path))),
        Effect.map((messages) => messages ?? []),
        paced,
        Effect.orDie,
      ),
  })

  return new Map<string, Harness.TranscriptRecord>([
    ["agy", fileRecord(fs, (source) => Effect.succeed(agyTranscriptPath(source)), agyTranscript, agyUnsaid)],
    [
      "claude",
      fileRecord(fs, (source) => Effect.succeed(claudeTranscriptPath(source)), claudeTranscript, claudeUnsaid),
    ],
    ["grok", storeRecord(grokStore)],
    ["opencode", storeRecord(opencodeStore)],
    ["pi", fileRecord(fs, (source) => piSessionFile(fs, source), piTranscript, piUnsaid)],
  ])
})
