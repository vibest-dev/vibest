import { Effect, FileSystem } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { agy } from "./agy.ts"
import { claudeTranscript, claudeTranscriptPath } from "./claude-transcript.ts"
import { claude } from "./claude.ts"
import { grok } from "./grok.ts"
import { harnessPlugin } from "./harness-plugin.ts"
import { opencode } from "./opencode.ts"
import { piTranscriptReader } from "./pi-transcript.ts"
import { pi } from "./pi.ts"
import { claudeSubscription } from "./subscriptions/claude.ts"
import { piSubscription } from "./subscriptions/pi.ts"
import { fileTranscript } from "./transcript-file.ts"

export const piPlugin = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const fs = yield* FileSystem.FileSystem

  return harnessPlugin({ ...pi, subscription: piSubscription(spawner), transcript: piTranscriptReader(fs) })
})

export const claudePlugin = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const fs = yield* FileSystem.FileSystem
  const transcript = fileTranscript(fs, claudeTranscriptPath, claudeTranscript)

  return harnessPlugin({ ...claude, subscription: claudeSubscription(spawner), transcript })
})

export const agyPlugin = Effect.map(FileSystem.FileSystem, (fs) => harnessPlugin(agy(fs)))

export const grokPlugin = Effect.succeed(harnessPlugin(grok))

export const opencodePlugin = Effect.succeed(harnessPlugin(opencode))

export { agy, claude, grok, opencode, pi }
