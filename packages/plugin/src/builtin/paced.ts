import { Effect } from "effect"

export const paced = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Effect.timed(work), ([took, result]) => Effect.as(Effect.sleep(took), result))
