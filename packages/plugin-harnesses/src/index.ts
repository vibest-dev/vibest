import { agy } from "./agy.ts"
import { claude } from "./claude.ts"
import { codex } from "./codex.ts"
import { grok } from "./grok.ts"
import { harnessPlugin } from "./harness-plugin.ts"
import { opencode } from "./opencode.ts"
import { pi } from "./pi.ts"
import { claudeSubscription } from "./subscriptions/claude.ts"
import { piSubscription } from "./subscriptions/pi.ts"

export const piPlugin = harnessPlugin(pi, piSubscription)
export const claudePlugin = harnessPlugin(claude, claudeSubscription)
export const agyPlugin = (readTranscript: (file: string) => string) => harnessPlugin(agy(readTranscript))
export const grokPlugin = harnessPlugin(grok)
export const opencodePlugin = harnessPlugin(opencode)
export const codexPlugin = harnessPlugin(codex)

export { agy, claude, codex, grok, opencode, pi }
