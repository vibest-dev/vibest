import { Config, Effect, FileSystem } from "effect"

import { agy } from "./agy.ts"
import { claudeRequests } from "./claude-request.ts"
import { claudeReader } from "./claude-transcript.ts"
import { claude } from "./claude.ts"
import { codexReader } from "./codex-transcript.ts"
import { codex } from "./codex.ts"
import { copilot } from "./copilot.ts"
import { grokReader } from "./grok-transcript.ts"
import { grok } from "./grok.ts"
import { harnessPlugin } from "./harness-plugin.ts"
import { opencodeReader } from "./opencode-transcript.ts"
import { opencode } from "./opencode.ts"
import { piReader } from "./pi-transcript.ts"
import { pi } from "./pi.ts"
import { qwen } from "./qwen.ts"
import { SqliteFile } from "./sqlite-file.ts"
import { claudeSubscription } from "./subscriptions/claude.ts"
import { piSubscription } from "./subscriptions/pi.ts"
import { vibeReader } from "./vibe-transcript.ts"
import { vibe } from "./vibe.ts"

const files = Effect.service(FileSystem.FileSystem)
const stores = Effect.service(SqliteFile.Service)

export const piPlugin = Effect.flatMap(files, (fs) =>
  harnessPlugin({ ...pi, transcript: piReader(fs) }, piSubscription),
)

export const claudePlugin = Effect.flatMap(files, (fs) =>
  harnessPlugin({ ...claude, request: claudeRequests(fs), transcript: claudeReader(fs) }, claudeSubscription),
)

export const codexPlugin = Effect.flatMap(files, (fs) => harnessPlugin({ ...codex(fs), transcript: codexReader(fs) }))

export const agyPlugin = Effect.flatMap(files, (fs) => harnessPlugin(agy(fs)))

export const grokPlugin = Effect.flatMap(stores, (sqlite) => harnessPlugin({ ...grok, transcript: grokReader(sqlite) }))

export const opencodePlugin = Effect.flatMap(stores, (sqlite) =>
  harnessPlugin({ ...opencode, transcript: opencodeReader(sqlite) }),
)

export const copilotPlugin = Effect.flatMap(files, (fs) => harnessPlugin(copilot(fs)))

export const qwenPlugin = Effect.flatMap(files, (fs) => harnessPlugin(qwen(fs)))

export const vibePlugin = Effect.gen(function* () {
  const fs = yield* files
  const vibeHome = yield* Config.String("VIBE_HOME").pipe(Config.withDefault(""), Effect.orDie)

  return yield* harnessPlugin({ ...vibe(vibeHome), transcript: vibeReader(fs) })
})

export { agy, claude, codex, copilot, grok, opencode, pi, qwen, vibe }
