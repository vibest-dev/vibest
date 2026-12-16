import { type Activity, loudest, shownStatus, type VibestSession } from "./vibest-model.ts"

export const projectStatus = (sessions: readonly VibestSession[], openAttention: number): Activity =>
  openAttention > 0 ? "blocked" : loudest(sessions.map(shownStatus))
