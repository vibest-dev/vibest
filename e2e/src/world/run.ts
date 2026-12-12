import type { World } from "../world.ts"

export interface Run {
  readonly harness?: string
  readonly flags?: ReadonlyArray<string>
  readonly prompt: string
}

export const runArgs = ({ harness, flags = [], prompt }: Run): ReadonlyArray<string> => [
  "run",
  ...(harness === undefined ? [] : ["--harness", harness]),
  ...flags,
  "--",
  prompt,
]

export const runId = async (w: World, run: Run, options: Parameters<World["okViaEntry"]>[1] = {}) =>
  (JSON.parse(await w.okViaEntry(runArgs(run), options)) as { sessionId: string }).sessionId
