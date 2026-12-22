import fs from "node:fs/promises"
import path from "node:path"

import { turnSettled } from "../agent-status.ts"
import type { Check } from "../check.ts"
import { ask, creatorIn, holdsSlowMessageModel, piDir } from "../fake-model.ts"
import { alive, binary, expect, needs, row, rows, SESSIONS, until } from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { idle, idleStoppedThenWoken, oldInstall, RESTARTING, type Row } from "./restart.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "U6-hc",
    covers: ["D7"],
    title:
      "vibest server restart --agents onto another vibest stops an old idle Pi root session, whose next message resumes it on the same session and conversation as a new process, stops its idle subagent too, shows idle once its harness reports ready, and a subagent result still reaches it",
    run: async (w) => {
      needs("pi", "hc", "python3")
      const model = holdsSlowMessageModel()
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const agentDir = await piDir(w, "pi-hc-restart", model.url)
      const core = await isolatedCore(w, agentDir, "hc-restart")

      try {
        const repo = await project(w, "hc-restart")
        const { old, wrapper, point, env, restart } = await oldInstall(w, "hc-restart")
        const piEnv = `PI_CODING_AGENT_DIR=${agentDir}`

        const entry = () =>
          row<Row>(
            w,
            `SELECT s.id, s.harness_session_id, s.pid, s.version FROM ${SESSIONS} s
                 WHERE s.agent_type = 'coordinator' AND s.ended_at IS NULL AND s.directory = ?`,
            repo,
          )

        const reached = (what: string, marker: string) =>
          until(
            what,
            () =>
              model.seen.some((m) => {
                const last = m.at(-1)!

                return (
                  creatorIn(m[0] ?? "") === undefined &&
                  last.includes("<vibest-agent-message>") &&
                  last.includes(marker)
                )
              }),
            120_000,
          ).catch(async (e: Error) => {
            const log = await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(() => "")
            throw new Error(`${e.message}\nterminals:\n${await core.screens()}\nvibestd.log:\n${log.slice(-4000)}`)
          })

        const delegate = async (marker: string) => {
          const started = await w.okViaEntry(
            ["run", "--harness", "pi", "--runtime", "hc", "--env", piEnv, ask(marker)],
            {
              cwd: repo,
              env,
              bin: wrapper,
            },
          )

          await reached(`the root session's execution on the result of ${marker}`, `done-${marker}`)

          return (JSON.parse(started) as { sessionId: string }).sessionId
        }

        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: agentDir, PATH: env.PATH },
          extra: ["--runtime", "hc"],
          bin: wrapper,
          hc: { run: core.hc },
          timeoutMs: 60_000,
        })
        const sub = await delegate("zero")
        await until(
          "the root session reports the old integration and its conversation",
          () => {
            const row = entry()

            return row?.version === old && row.harness_session_id !== null && row.pid !== null
          },
          60_000,
        )
        const before = entry()!
        await idle(w, sub)
        await idle(w, before.id)

        await point(binary)
        const out = await restart(repo)
        expect(RESTARTING.test(out), `the root session was not offered for a restart: ${out}`)
        await idleStoppedThenWoken(w, before.id, before.pid!, (args) => w.ok(args, { cwd: repo, env }))
        await until(
          "the root session restarted on this integration",
          () => {
            const now = entry()

            return now?.pid != null && now.pid !== before.pid && now.version !== old && now.version !== null
          },
          120_000,
        ).catch(async (e: Error) => {
          throw new Error(`${e.message}: ${JSON.stringify(entry())}\nterminals:\n${await core.screens()}`)
        })
        const after = entry()!
        expect(after.id === before.id, `the root session changed: ${before.id} -> ${after.id}`)
        expect(
          after.harness_session_id === before.harness_session_id,
          `the conversation changed: ${before.harness_session_id} -> ${after.harness_session_id}`,
        )
        expect(!alive(before.pid!), `the old harness ${before.pid} still runs`)

        const restarted = (id: string) =>
          rows<{ reason: string | null }>(w, "SELECT end_reason AS reason FROM process WHERE session_id = ?", id).some(
            (p) => p.reason === "restart",
          )

        expect(restarted(sub), `the subagent ${sub} was not restarted: ${out}`)

        const statuses = async () => {
          const all = await w.json<Record<string, { status: string }>>(["api", "session.status"], { cwd: repo })

          return all[before.id] === undefined ? [] : [all[before.id]!]
        }

        await until(
          "the root session idle once its restarted harness reported ready",
          async () => {
            const now = await statuses()

            return now.length === 1 && now.every((s) => turnSettled(s.status))
          },
          30_000,
        ).catch(async (e: Error) => {
          throw new Error(`${e.message}: ${JSON.stringify(await statuses())}\nterminals:\n${await core.screens()}`)
        })
        await delegate("after")

        const ends = rows<{ reason: string | null }>(
          w,
          "SELECT end_reason AS reason FROM process WHERE session_id = ? ORDER BY id",
          before.id,
        )

        expect(
          JSON.stringify(ends.map((e) => e.reason)) === '["restart",null]',
          `${before.id}'s processes: ${JSON.stringify(ends)}`,
        )
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
