import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { ask, delegatingModel } from "../fake-model.ts"
import { binary, expect, EXECUTIONS, needs, rows, SESSIONS, until } from "../world.ts"
import { claudeEntry } from "./inbox.ts"
import { idle, idleStoppedThenWoken, oldInstall, RESTARTING, type Row } from "./restart.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "U6-claude-entry",
    covers: ["D7"],
    title:
      "vibest server restart --agents onto another vibest stops an old idle Claude root session with its subagent, and its next message resumes it in a new pane; afterwards the root session runs on this integration and messages reach it: a send from its subagent and a run through the root session",
    run: async (w) => {
      needs("claude", "pi", "herdr", "python3")
      const model = delegatingModel("pi")
      const install = await oldInstall(w, "centry")
      const TITLE = "Answer probe"
      let c: Awaited<ReturnType<typeof claudeEntry>> | undefined

      try {
        c = await claudeEntry(w, "centry", model, () => "ok", install)

        const entry = () =>
          rows<Row>(
            w,
            `SELECT s.id, s.harness_session_id, s.pid, s.version FROM ${SESSIONS} s WHERE s.id = ?`,
            c!.entryId,
          )[0]

        await until(
          "the root session reports the old integration",
          () => entry()?.version === install.old && entry()?.pid != null,
          120_000,
        )
        const sub = await c.start(TITLE, "cebefore")
        await c.result(sub, TITLE, "cebefore", 0)
        await idle(w, sub)
        await idle(w, c.entryId)
        const before = entry()!

        const address = async () =>
          (
            await w
              .json<{ data: Array<{ sessionId: string; terminal: unknown }> }>(["ls"], {
                cwd: c!.repo,
                env: install.env,
              })
              .then((l) => l.data)
          ).find((e) => e.sessionId === before.id)?.terminal

        const addressBefore = await address()
        expect(addressBefore != null, "the root session has no terminal address before the restart")

        await install.point(binary)

        const out = await install.restart(c.repo)
        expect(RESTARTING.test(out), `the root session was not offered for a restart: ${out}`)
        await idleStoppedThenWoken(w, before.id, before.pid!, (args) => w.ok(args, { cwd: c!.repo, env: install.env }))
        await until(
          "the root session restarted on this integration",
          () => {
            const now = entry()

            return now?.pid != null && now.pid !== before.pid && now.version !== install.old && now.version !== null
          },
          120_000,
        ).catch(async (e: Error) => {
          throw new Error(`${e.message}: ${JSON.stringify(entry())}; its screen:\n${await c!.screen()}`)
        })
        expect(
          entry()?.harness_session_id === before.harness_session_id,
          `the conversation changed: ${before.harness_session_id} -> ${entry()?.harness_session_id}`,
        )
        const addressAfter = await address()
        expect(
          JSON.stringify(addressAfter) !== JSON.stringify(addressBefore),
          `the restarted root session is still in its old terminal ${JSON.stringify(addressBefore)}`,
        )

        const after = c.delivered(sub)
        await w.ok(["send", sub, "--", ask("ceafter")], { cwd: c.repo, env: install.env })
        await c.result(sub, TITLE, "ceafter", after).catch(async (e: Error) => {
          const log = await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(() => "")

          const inbox = rows(
            w,
            "SELECT id, status, sender_session_id FROM inbox WHERE recipient_session_id = ? ORDER BY id",
            c!.entryId,
          )

          const executions = rows(w, `SELECT * FROM ${EXECUTIONS} t WHERE session_id = ? ORDER BY id`, c!.entryId)
          throw new Error(
            `${e.message}\ninbox: ${JSON.stringify(inbox)}\nexecutions: ${JSON.stringify(executions)}\nvibestd.log:\n${log.slice(-6000)}`,
          )
        })
        await c.start("Second probe", "cesecond")
      } finally {
        model.stop()
        await c?.close()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
