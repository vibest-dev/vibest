import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { ACTOR_MIGRATION_ID } from "../schema.sql.ts"

const withActor = (data: string) => {
  const { by, ...rest }: { readonly by?: unknown } = JSON.parse(data)

  return by === undefined ? undefined : JSON.stringify({ ...rest, actor: by })
}

export const actorMigration: Migration = {
  id: ACTOR_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const events = yield* tx<{ position: number; data: string }>`SELECT position, data FROM event
        WHERE type IN ('process.ended.1', 'session.handoff.1')`

      for (const event of events) {
        const next = withActor(event.data)

        if (next !== undefined) yield* tx`UPDATE event SET data = ${next} WHERE position = ${event.position}`
      }
    }),
}
