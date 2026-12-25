import { Effect, FileSystem } from "effect"

import { agy } from "./agy.ts"
import { claudeReader } from "./claude-transcript.ts"
import { claude } from "./claude.ts"
import { grok } from "./grok.ts"
import { harnessPlugin } from "./harness-plugin.ts"
import { opencode } from "./opencode.ts"
import { pi } from "./pi.ts"
import { claudeSubscription } from "./subscriptions/claude.ts"
import { piSubscription } from "./subscriptions/pi.ts"

const files = Effect.service(FileSystem.FileSystem)

export const piPlugin = harnessPlugin(pi, piSubscription)

export const claudePlugin = Effect.flatMap(files, (fs) =>
  harnessPlugin({ ...claude, transcript: claudeReader(fs) }, claudeSubscription),
)

export const agyPlugin = Effect.flatMap(files, (fs) => harnessPlugin(agy(fs)))

export const grokPlugin = harnessPlugin(grok)

export const opencodePlugin = harnessPlugin(opencode)

export { agy, claude, grok, opencode, pi }
