import { Effect, FileSystem } from "effect"

import { agy } from "./agy.ts"
import { claudeRequests } from "./claude-request.ts"
import { claudeReader } from "./claude-transcript.ts"
import { claude } from "./claude.ts"
import { copilot } from "./copilot.ts"
import { grokReader } from "./grok-transcript.ts"
import { grok } from "./grok.ts"
import { harnessPlugin } from "./harness-plugin.ts"
import { opencodeReader } from "./opencode-transcript.ts"
import { opencode } from "./opencode.ts"
import { piReader } from "./pi-transcript.ts"
import { pi } from "./pi.ts"
import { SqliteFile } from "./sqlite-file.ts"
import { claudeSubscription } from "./subscriptions/claude.ts"
import { piSubscription } from "./subscriptions/pi.ts"

const files = Effect.service(FileSystem.FileSystem)
const stores = Effect.service(SqliteFile.Service)

export const piPlugin = Effect.flatMap(files, (fs) =>
  harnessPlugin({ ...pi, transcript: piReader(fs) }, piSubscription),
)

export const claudePlugin = Effect.flatMap(files, (fs) =>
  harnessPlugin({ ...claude, request: claudeRequests(fs), transcript: claudeReader(fs) }, claudeSubscription),
)

export const agyPlugin = Effect.flatMap(files, (fs) => harnessPlugin(agy(fs)))

export const grokPlugin = Effect.flatMap(stores, (sqlite) => harnessPlugin({ ...grok, transcript: grokReader(sqlite) }))

export const opencodePlugin = Effect.flatMap(stores, (sqlite) =>
  harnessPlugin({ ...opencode, transcript: opencodeReader(sqlite) }),
)

export const copilotPlugin = Effect.flatMap(files, (fs) => harnessPlugin(copilot(fs)))

export { agy, claude, copilot, grok, opencode, pi }
