import { Effect } from "effect"

import type { Migration } from "../migration.ts"

export const automationAgentSessionMigration: Migration = {
  id: "20261231000000_automation_agent_session",
  up: (sql) => sql.unsafe("ALTER TABLE automation ADD COLUMN agent_session_id TEXT").pipe(Effect.asVoid),
}
