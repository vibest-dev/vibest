import { environmentNote } from "@vibest/state/panel-data"
import type { VibestEnvironment } from "@vibest/state/vibest-model"

export const offlineLine = (environments: readonly VibestEnvironment[], computer: VibestEnvironment): string =>
  computer.status === "needs_login" ? environmentNote(environments, computer) : `${computer.name} is disconnected.`

export const awayLine = (environments: readonly VibestEnvironment[], environmentId: string): string | null => {
  const computer = environments.find((each) => each.environmentId === environmentId && each.status !== "connected")

  return computer ? offlineLine(environments, computer) : null
}
