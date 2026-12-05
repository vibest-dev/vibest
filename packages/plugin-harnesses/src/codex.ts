import type { Harness } from "@vibest/plugin/effect"
import { Effect, Predicate } from "effect"

import { noProvider, opt } from "./models.ts"
import { parseJson, record } from "./subscriptions/index.ts"

export const codexModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const models = record(parseJson(lines.find((line) => line.startsWith("{"))))?.models

  if (!Array.isArray(models)) return undefined

  return models.flatMap((model) => {
    const m = record(model)

    return Predicate.isString(m?.slug) && m.visibility === "list"
      ? [
          {
            model: m.slug,
            ...(Predicate.isString(m.display_name) && { name: m.display_name }),
            ...(Predicate.isString(m.description) && { description: m.description }),
            default: false,
          },
        ]
      : []
  })
}

const codexStartup: NonNullable<Harness.HarnessDefinition["startup"]> = Effect.succeed((pane) =>
  Effect.gen(function* () {
    const screen = yield* pane.screen

    if (screen.includes("Trust this folder?") && screen.includes("1. Trust and continue"))
      yield* pane.sendKeys(["enter"])
  }),
)

const LINE_KILLS = 30

export const codex: Harness.HarnessDefinition = {
  id: "codex",
  binary: "codex",
  integration: null,
  delivery: "typed",
  ownSessionId: false,
  systemPromptInPrompt: true,
  interruptKey: "esc",
  promptArgs: ["--"],
  clearKeys: ["ctrl+e", ...Array.from({ length: LINE_KILLS }, () => ["ctrl+u", "ctrl+h"]).flat()],
  startup: codexStartup,
  ready: "runtime",
  version: { min: "0.163.0", update: ["codex", "update"] },
  checkProvider: noProvider("codex"),
  launchArgs: (i) => [
    ...(i.resume && i.sessionId ? ["resume", i.sessionId] : []),
    "--dangerously-bypass-approvals-and-sandbox",
    "-c",
    "check_for_update_on_startup=false",
    "--add-dir",
    i.projectDir,
    ...(i.scratchpadDir ? ["--add-dir", i.scratchpadDir] : []),
    ...opt("-m", i.model),
  ],
  models: { args: () => ["debug", "models"], answer: codexModels },
}
