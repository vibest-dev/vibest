import type { Check } from "../check.ts"
import { expect, row, until, type World } from "../world.ts"
import { piProject } from "./exits.ts"
import { project as newRepository } from "./inbox.ts"

type Actor = { type?: string; environmentId?: string; sessionId?: string; harness?: string; harnessSessionId?: string }

const actorOf = (w: World, sessionId: string, type: string) => {
  const found = row<{ data: string }>(
    w,
    "SELECT data FROM event WHERE aggregate_id = ? AND type = ? ORDER BY seq DESC LIMIT 1",
    sessionId,
    type,
  )

  return found === undefined ? undefined : (JSON.parse(found.data) as { actor?: Actor }).actor
}

const S83: Check = {
  id: "S83",
  title:
    "a session that archives another session is recorded as actor in that session.archived event, with the archiving session's id",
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

      const actor = actorOf(w, sub, "session.archived.3")
      expect(
        actor?.type === "session" && actor.environmentId === w.environmentId && actor.sessionId === entry,
        `session.archived of ${sub} records actor ${JSON.stringify(actor)}`,
      )
    } finally {
      await p.close()
    }
  },
}

const S83Cli: Check = {
  id: "S83-cli",
  title:
    "vibest issue create by a Claude Code that is no vibest session (CLAUDECODE=1 and CLAUDE_CODE_SESSION_ID in its environment) is recorded as the user actor with that harness and harness session",
  run: async (w) => {
    const repo = await newRepository(w, "s83-cli")
    await w.freshServer()
    await w.ok(["project", "add"], { cwd: repo })
    await w.ok(["issue", "create", "declared by claude"], {
      cwd: repo,
      env: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s83-claude-session" },
    })

    const found = row<{ data: string }>(w, "SELECT data FROM event WHERE type = 'project.issue.created.3'")
    const actor = found === undefined ? undefined : (JSON.parse(found.data) as { actor?: Actor }).actor

    expect(
      actor?.type === "user" && actor.harness === "claude" && actor.harnessSessionId === "s83-claude-session",
      `project.issue.created records actor ${JSON.stringify(actor)}`,
    )
  },
}

export default [S83, S83Cli]
