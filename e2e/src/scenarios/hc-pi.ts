import type { Check } from "../check.ts"
import { ask, delegatingModel, piDir } from "../fake-model.ts"
import { entryInLs, expect, needs, rows, runId, runtimeOf, until } from "../world.ts"
import { addressOf, isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"

type Process = { readonly id: number; readonly pid: number | null; readonly conversation: string | null }

const processes = (w: Parameters<Check["run"]>[0], id: string) =>
  rows<Process & { readonly reason: string | null }>(
    w,
    "SELECT id, pid, harness_session_id AS conversation, end_reason AS reason FROM process WHERE session_id = ? ORDER BY id",
    id,
  )

const checks: ReadonlyArray<Check> = [
  {
    id: "S88",
    title:
      "herdr-core runtime: after herdr-core and vibestd both restart, no Pi that vibest started runs on outside vibest: the core brings each terminal back without its harness, vibest records the exits and keeps the sessions, and a send to a subagent resumes it on its own conversation and its reply reaches the root session",
    run: async (w) => {
      needs("pi", "hc")
      const model = delegatingModel("pi")
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-hc-cycle", model.url)
      const core = await isolatedCore(w, piAgentDir, "hc-cycle")

      try {
        const repo = await project(w, "hc-cycle")
        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: piAgentDir },
          processEnv: { CLAUDE_CONFIG_DIR: undefined },
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          timeoutMs: 60_000,
        })
        await entryInLs(w, repo, 60_000)

        const reached = (marker: string, sub: string) =>
          until(
            `the root session got ${marker} from ${sub}`,
            () => model.seen.some((m) => m.includes(sub) && m.includes(`done-${marker}`)),
            120_000,
          ).catch(async (e: Error) => {
            throw new Error(
              `${e.message}; the model saw: ${JSON.stringify(model.seen, null, 1)}\nterminals:\n${await core.screens()}`,
            )
          })

        const sub = await runId(
          w,
          {
            harness: "pi",
            flags: ["--runtime", "hc", "--env", `PI_CODING_AGENT_DIR=${piAgentDir}`, "--title", "Cycle"],
            prompt: ask("before"),
          },
          { cwd: repo, timeoutMs: 60_000 },
        )

        await reached("before", sub)
        const before = processes(w, sub).at(-1)!
        const address = addressOf(runtimeOf(w, sub).id!)

        expect((await core.stop()).code === 0, "hc server stop")
        await w.stopServer()
        expect((await core.hc("server", "start")).code === 0, "hc server start")

        const agentIn = async (at: string) =>
          (
            (await core.terminals()).find((t) => t.address === at && t.state === "live") as
              | { agent?: string }
              | undefined
          )?.agent

        await until(
          `the core brought the subagent's terminal ${address} back`,
          async () => (await agentIn(address)) !== undefined,
          30_000,
        )
        await Bun.sleep(5_000)
        const back = await agentIn(address)
        expect(back !== "pi", `the core ran Pi again in ${address} outside vibest:\n${await core.screens()}`)

        await w.ok(["server", "start"], { cwd: repo, env: core.env })
        await until(
          "vibest recorded the subagent's exit",
          () => processes(w, sub).at(-1)?.reason === "exited",
          60_000,
        ).catch(async (e: Error) => {
          throw new Error(`${e.message}: ${JSON.stringify(processes(w, sub))}\nterminals:\n${await core.screens()}`)
        })
        await until(
          `vibest closed the subagent's terminal ${address}`,
          async () => (await agentIn(address)) === undefined,
          30_000,
        )

        const listed = (
          await w.json<{ data: Array<{ sessionId: string; state: string }> }>(["ls", "--stopped"], { cwd: repo })
        ).data

        expect(
          listed.some((s) => s.sessionId === sub && s.state === "open"),
          `vibest ls --stopped does not list ${sub} as open: ${JSON.stringify(listed)}`,
        )

        await w.okViaEntry(["send", sub, ask("after")], { cwd: repo, timeoutMs: 120_000 })
        await reached("after", sub)
        const after = processes(w, sub).at(-1)!
        expect(after.id > before.id, `the subagent did not start a new process: ${JSON.stringify(processes(w, sub))}`)
        expect(
          after.conversation === before.conversation,
          `the subagent's conversation changed: ${before.conversation} -> ${after.conversation}`,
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
