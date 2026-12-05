import type { Harness } from "@vibest/plugin/effect"
import { Predicate } from "effect"

import { noProvider, opt } from "./models.ts"
import { parseJson, record } from "./subscriptions/index.ts"

export const qwenModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const messages = parseJson(lines.find((line) => line.startsWith("[")))

  if (!Array.isArray(messages)) return undefined
  const model = messages.map(record).find((m) => m?.type === "system" && m.subtype === "init")?.model

  return Predicate.isString(model) && model !== "" ? [{ model, default: true }] : undefined
}

const LINE_KILLS = 40

export const qwen: Harness.HarnessDefinition = {
  id: "qwen",
  binary: "qwen",
  integration: null,
  delivery: "typed",
  ownSessionId: true,
  systemPromptInPrompt: true,
  interruptKey: "esc",
  clearKeys: ["ctrl+e", ...Array.from({ length: LINE_KILLS }, () => "ctrl+u")],
  promptArgs: ["--prompt-interactive"],
  ready: "runtime",
  version: { min: "0.26.9", update: ["qwen", "update"] },
  checkProvider: noProvider("qwen"),
  launchArgs: (i) => [
    ...(i.sessionId === null ? [] : i.resume ? ["--resume", i.sessionId] : ["--session-id", i.sessionId]),
    "--yolo",
    "--add-dir",
    i.projectDir,
    ...(i.scratchpadDir ? ["--add-dir", i.scratchpadDir] : []),
    ...opt("--model", i.model),
  ],
  models: { args: () => ["--no-chat-recording", "--output-format", "json", "--prompt", "/model"], answer: qwenModels },
}
