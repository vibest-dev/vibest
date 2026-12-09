import type { Check } from "../check.ts"
import { expect, row, until, type World } from "../world.ts"
import { piProject } from "./exits.ts"

type By = { type?: string; session?: string; harness?: string; harnessSessionId?: string }

const factBy = (w: World, sessionId: string, type: string) => {
  const found = row<{ data: string }>(
    w,
    "SELECT data FROM event WHERE aggregate_id = ? AND type = ? ORDER BY seq DESC LIMIT 1",
    sessionId,
    `${type}.1`,
  )

  return found === undefined ? undefined : (JSON.parse(found.data) as { by?: By }).by
}

const S83: Check = {
  id: "S83",
  title:
    "a session that archives another session is recorded as by in that session.archived event, with the archiving session's id",
  run: async (w) => {
    const p = await piProject(w, "s83")

    try {
      p.model.release()
      const sub = await p.runSub("one")
      await until("the subagent's execution to end", () => p.idle(sub), 90_000)

      const entry = row<{ parent: string | null }>(
        w,
        "SELECT parent_session_id AS parent FROM session WHERE id = ?",
        sub,
      )?.parent

      expect(entry != null, `${sub} has no creator`)
      await w.okViaEntry(["archive", sub], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })

      const by = factBy(w, sub, "session.archived")
      expect(
        by?.type === "agent" && by.session === entry,
        `session.archived of ${sub} records by ${JSON.stringify(by)}`,
      )
    } finally {
      await p.close()
    }
  },
}

export default [S83]
