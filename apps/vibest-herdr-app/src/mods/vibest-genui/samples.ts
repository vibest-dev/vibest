import type { Ui } from "./engine.ts"
import compiled from "./samples.json"

export interface Sample {
  readonly name: string
  readonly summary: string
  readonly express: string
  readonly errors: readonly string[]
  readonly ui: Ui
}

export const samples: readonly Sample[] = compiled.samples.map((sample) => ({
  name: sample.name,
  summary: sample.summary,
  express: sample.express,
  errors: "errors" in sample ? (sample.errors ?? []) : [],
  ui: { engine: "a2ui", source: JSON.stringify("messages" in sample ? sample.messages : [], null, 2) },
}))
