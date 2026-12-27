import { environmentNote } from "@vibest/state/panel-data"
import type { VibestEnvironment } from "@vibest/state/vibest-model"

export const awayLine = (environments: readonly VibestEnvironment[], environmentId: string): string | null => {
  const computer = environments.find((each) => each.environmentId === environmentId && each.status !== "connected")

  if (!computer) return null

  return computer.status === "needs_login"
    ? environmentNote(environments, computer)
    : `${computer.name} is disconnected.`
}
