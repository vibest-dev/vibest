import path from "node:path"

import type { Session } from "@vibest/schema/session"

import type { Check } from "../check.ts"
import { alive, binary, expect, row, rows, SESSIONS, until, type World } from "../world.ts"
import { RESTARTING, type Row } from "./restart.ts"
import { piWorker, statusCore, type StatusCore, type StatusHarness } from "./terminal-status.ts"

const LATE_REQUESTS_MS = 10_000
const CONNECTION_TEST = "HEAD /api/hello"

const started: Record<StatusHarness, (w: World, core: StatusCore) => Promise<string>> = {
  claude: (_w, { worker }) => worker("claude"),
  pi: (w, { model, worker }) => piWorker(w, model, worker),
  opencode: (_w, { worker }) => worker("opencode"),
}

const reopened = (harness: StatusHarness, name: string): Check => {
  const id = `U6-idle-${harness}`

  return {
    id,
    title: `vibest server restart --agents opens an idle ${name} again by itself, in a new terminal on the same conversation: it sends the model no request (only ${CONNECTION_TEST} is allowed, the connection test without a body that Claude Code sends when it starts, also when the server lists its models) and gets no message and no execution, and the next message is answered in that conversation`,
    run: (w, evidence) =>
      statusCore(w, evidence, id, harness, async (core) => {
        const { env, model } = core
        const at = { cwd: w.repository, env, timeoutMs: 60_000 }
        const agent = await started[harness](w, core)

        const replied = (text: string) =>
          until(
            `the reply ${text}`,
            async () =>
              (await w.json<typeof Session.Result.Encoded>(["result", agent], at)).reply?.text?.includes(text) === true,
            60_000,
          )

        const process = () =>
          row<Row & { ready: number | null; process: number }>(
            w,
            `SELECT s.id, s.harness_session_id, s.pid, s.version, p.ready_at AS ready, p.id AS process
              FROM ${SESSIONS} s JOIN process p ON p.session_id = s.id AND p.ended_at IS NULL WHERE s.id = ?`,
            agent,
          )

        const said = () => ({
          inbox: rows(w, "SELECT id FROM inbox WHERE recipient_session_id = ?", agent).length,
          executions: rows(w, "SELECT id FROM execution WHERE session_id = ?", agent).length,
        })

        const listed = async () =>
          (
            await w.json<{ data: ReadonlyArray<{ sessionId: string; state: string; terminal: unknown }> }>(["ls"], at)
          ).data.find((session) => session.sessionId === agent)

        await model.next("FIRST-ANSWER")
        await replied("FIRST-ANSWER")
        await Bun.sleep(LATE_REQUESTS_MS)
        const before = process()!
        const saidBefore = said()
        const listedBefore = await listed()
        const receivedBefore = model.received.length

        const pty = ["python3", "-I", path.join(import.meta.dirname, "..", "terminal.py"), binary]

        const restarted = await w.run(w.repository, [...pty, "server", "restart", "--agents"], {
          env,
          stdin: "y\n",
          timeoutMs: 180_000,
        })

        expect(
          restarted.code === 0 && RESTARTING.test(restarted.stdout),
          `vibest server restart --agents exited ${restarted.code}: ${restarted.stdout}${restarted.stderr}`,
        )
        await until(
          "the idle agent open again",
          () => {
            const now = process()

            return now !== undefined && now.process !== before.process && now.ready !== null && now.pid !== null
          },
          120_000,
        )
        await Bun.sleep(LATE_REQUESTS_MS)

        const after = process()!
        const received = model.received.slice(receivedBefore)
        const asked = received.filter((request) => request !== CONNECTION_TEST)
        const listedAfter = await listed()
        await w.writeEvidence(
          path.join(evidence, `${id}.json`),
          JSON.stringify(
            { before, after, saidBefore, saidAfter: said(), listedBefore, listedAfter, received, asked },
            null,
            2,
          ),
        )
        expect(asked.length === 0, `the model was asked on opening: ${asked.join(", ")}`)
        expect(
          JSON.stringify(said()) === JSON.stringify(saidBefore),
          `it was told something: ${JSON.stringify(said())}`,
        )
        expect(
          listedAfter?.state === "open" && listedAfter.terminal != null,
          `it is not listed as open: ${JSON.stringify(listedAfter)}`,
        )
        expect(
          JSON.stringify(listedAfter?.terminal) !== JSON.stringify(listedBefore?.terminal),
          "it is still in its old terminal",
        )
        expect(!alive(before.pid!) && alive(after.pid!), `its harness ${before.pid} was not replaced by ${after.pid}`)
        expect(after.harness_session_id === before.harness_session_id, "its conversation changed")

        await w.ok(["send", agent, "--", "SECOND-ASK"], at)
        await until("the next message at the model", () => model.waiting.length > 0, 60_000)
        expect(
          model.requests.at(-1)!.includes("FIRST-ANSWER") && model.requests.at(-1)!.includes("SECOND-ASK"),
          "the next message is not in the same conversation",
        )
        await model.next("SECOND-ANSWER")
        await replied("SECOND-ANSWER")
        expect(process()?.process === after.process, "the next message started another process")
      }),
  }
}

const checks: ReadonlyArray<Check> = [
  reopened("claude", "Claude Code"),
  reopened("pi", "Pi"),
  reopened("opencode", "OpenCode"),
]

export default { source: import.meta.filename, checks }
