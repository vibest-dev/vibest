import {
  agyPlugin,
  claudePlugin,
  codexPlugin,
  copilotPlugin,
  grokPlugin,
  kiloPlugin,
  kimiPlugin,
  ompPlugin,
  opencodePlugin,
  piPlugin,
  qwenPlugin,
  vibePlugin,
} from "@vibest/plugin-harnesses"
import idleStop from "@vibest/plugin-idle-stop"
import reportReminder from "@vibest/plugin-report-reminder"
import type { Plugin } from "@vibest/plugin/builtin"
import { plugin as runtimeHerdrCore } from "@vibest/runtime-herdr-core/plugin"
import { plugin as runtimeHerdr } from "@vibest/runtime-herdr/plugin"
import { plugin as runtimeRex } from "@vibest/runtime-rex/plugin"
import { Effect, type Schema } from "effect"

import { agentFilesPlugin } from "./agent-files.ts"
import { agentPlugin } from "./agent.ts"
import { guardPlugin } from "./guard.ts"
import { runtimeChoicePlugin } from "./runtime-choice.ts"

export { SqliteFile } from "@vibest/plugin-harnesses/sqlite-file"

export { idleStop }

export interface Builtin {
  readonly source: string
  readonly revision: string
  readonly options: Schema.JsonObject
  readonly plugin: Plugin.Plugin
  readonly optional?: boolean
  readonly revise?: Effect.Effect<{ readonly revision: string; readonly plugin: Plugin.Plugin }>
}

const builtin = (plugin: Plugin.Plugin): Builtin => ({
  source: `builtin:${plugin.id}`,
  revision: plugin.id,
  options: {},
  plugin,
})

export const pre = (home: string) =>
  Effect.gen(function* () {
    const pi = yield* piPlugin
    const omp = yield* ompPlugin
    const claude = yield* claudePlugin
    const codex = yield* codexPlugin
    const kimi = yield* kimiPlugin
    const agy = yield* agyPlugin
    const grok = yield* grokPlugin
    const opencode = yield* opencodePlugin
    const copilot = yield* copilotPlugin
    const kilo = yield* kiloPlugin
    const qwen = yield* qwenPlugin
    const vibe = yield* vibePlugin
    const herdrCore = yield* runtimeHerdrCore
    const herdr = yield* runtimeHerdr
    const rex = yield* runtimeRex
    const agentFiles = yield* agentFilesPlugin(home)

    return [
      builtin(agentPlugin),
      builtin(guardPlugin),
      builtin(pi),
      builtin(omp),
      builtin(claude),
      builtin(codex),
      builtin(kimi),
      builtin(agy),
      builtin(grok),
      builtin(opencode),
      builtin(copilot),
      builtin(kilo),
      builtin(qwen),
      builtin(vibe),
      builtin(herdrCore),
      builtin(herdr),
      builtin(rex),
      builtin(runtimeChoicePlugin()),
      { ...builtin(agentFiles.plugin), revise: agentFiles.revise },
      { ...builtin(reportReminder), optional: true },
      { ...builtin(idleStop), optional: true },
    ]
  })
