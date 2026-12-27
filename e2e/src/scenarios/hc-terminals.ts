import fs from "node:fs/promises"
import path from "node:path"

import { turnSettled } from "../agent-status.ts"
import type { Check } from "../check.ts"
import { ask, holdsSlowMessageModel, type Message, piDir, reply, sseHeaders, text } from "../fake-model.ts"
import { expect, needs, row, rows, SESSIONS, until } from "../world.ts"
import { addressOf, isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"

const ATTACHED_TYPIST = `import os, pty, select, signal, struct, fcntl, termios, sys, time
text = sys.argv[1]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[2], sys.argv[2:])
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
def stop(_signal, _frame):
    os.kill(pid, signal.SIGTERM)
    sys.exit(0)
signal.signal(signal.SIGTERM, stop)
def drain(seconds):
    end = time.time() + seconds
    while time.time() < end:
        ready, _, _ = select.select([fd], [], [], 0.05)
        if ready:
            try:
                os.read(fd, 65536)
            except OSError:
                sys.exit(0)
drain(2)
for c in text:
    os.write(fd, c.encode())
    drain(0.05)
while True:
    drain(1)
`

const typedPiPlugin = (integration: string) => `import { Plugin } from "@vibest/plugin/builtin"
export default Plugin.define({
  id: "e2e.typed-pi",
  effect: (ctx) =>
    ctx.harness.transform((editor) => {
      editor.add({
        id: "typed-pi",
        binary: "pi",
        integration: ${JSON.stringify(integration)},
        ownHarnessSessionId: false,
        systemPromptInPrompt: false,
        interrupt: { keys: ["esc"] },
        delivery: "typed",
        promptArgs: ["--"],
        clearKeys: ["ctrl+u"],
        launchArgs: () => [],
        models: { args: () => [], answer: () => [{ model: "m", default: true }] },
      })
    }),
})
`

type Process = { terminal: string | null; pid: number | null; ready: number | null; ended: number | null }

const checks: ReadonlyArray<Check> = [
  {
    id: "S68",
    title:
      "herdr-core runtime: a terminal belongs to its harness run: a harness still running unready at its ready timeout leaves no terminal, a terminal vibest opened closes when its harness exits, a message after an exit, to a subagent or to the root session, opens a new terminal on the same conversation and is delivered, while a message queued for the root session when its harness exits (it and its terminal's shell are stopped first, so the shell keeps no job control over it) fails instead of starting it, and vibest archive closes the terminal of a running session",
    run: async (w) => {
      needs("pi", "hc")
      const model = holdsSlowMessageModel()
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const agentDir = await piDir(w, "pi-hc-terminals", model.url)
      const core = await isolatedCore(w, agentDir, "hc-terminals")
      const piEnv = `PI_CODING_AGENT_DIR=${agentDir}`

      const current = (id: string) =>
        row<Process>(
          w,
          `SELECT terminal, pid, ready_at AS ready, ended_at AS ended FROM process
           WHERE session_id = ? ORDER BY id DESC LIMIT 1`,
          id,
        )

      const terminalOf = (id: string) => addressOf(current(id)?.terminal ?? "@")

      const live = async (address: string) =>
        (await core.terminals()).some((t) => t.address === address && t.state === "live")

      const failing = async (what: string, e: Error) => {
        const log = await fs.readFile(`${w.vibestHome}/vibestd.log`, "utf8").catch(() => "")
        throw new Error(`${what}: ${e.message}\nterminals:\n${await core.screens()}\nvibestd.log:\n${log.slice(-4000)}`)
      }

      let stoppedShell: number | undefined

      const continueShell = () => {
        if (stoppedShell !== undefined) process.kill(stoppedShell, "SIGCONT")
        stoppedShell = undefined
      }

      const exitOf = async (id: string, signal: NodeJS.Signals = "SIGTERM") => {
        const pid = current(id)?.pid
        expect(pid !== null && pid !== undefined, `${id} reported no harness pid`)
        process.kill(pid!, signal)
        continueShell()
        await until(`${id}'s exit recorded`, () => current(id)?.ended !== null, 60_000).catch((e: Error) =>
          failing("exit", e),
        )
      }

      try {
        const repo = await project(w, "hc-terminals")
        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: agentDir },
          processEnv: { CLAUDE_CONFIG_DIR: undefined },
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          timeoutMs: 60_000,
        })

        const run = (marker: string) =>
          w.okViaEntry(["run", "--harness", "pi", "--runtime", "hc", "--env", piEnv, ask(marker)], {
            cwd: repo,
            timeoutMs: 90_000,
          })

        const a = (JSON.parse(await run("held")) as { sessionId: string }).sessionId
        await until(
          "the subagent ready and working",
          () => (current(a)?.ready ?? null) !== null && model.held() > 0,
          90_000,
        ).catch((e: Error) => failing("start", e))

        const resumedAfterExit = async (
          id: string,
          send: (text: string) => Promise<string>,
          queuedAtExit?: { readonly before: () => Promise<void>; readonly after: () => Promise<void> },
        ) => {
          const first = terminalOf(id)

          const conversation = () =>
            row<{ c: string | null }>(
              w,
              "SELECT harness_session_id AS c FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1",
              id,
            )?.c ?? null

          await until(`${id}'s conversation recorded`, () => conversation() !== null, 30_000)
          const before = conversation()
          await queuedAtExit?.before()
          await exitOf(id, queuedAtExit === undefined ? "SIGTERM" : "SIGKILL")
          await until(`the terminal ${first} closed with its harness`, async () => !(await live(first)), 30_000).catch(
            (e: Error) => failing("close", e),
          )
          await queuedAtExit?.after()

          const marker = `after-exit-${id}`
          await send(ask(marker))
          await until(
            `${id} resumed and ready`,
            () => {
              const now = current(id)

              return now !== undefined && now.ready !== null && now.ended === null
            },
            90_000,
          ).catch((e: Error) => failing("resume", e))
          const second = terminalOf(id)
          expect(
            second !== first && (await live(second)),
            `the resume did not open a new terminal: ${first}, ${second}`,
          )
          expect(conversation() === before, `the resume changed the conversation: ${before} -> ${conversation()}`)
          await until(
            `the message to ${id} delivered`,
            () =>
              row<{ s: string }>(
                w,
                "SELECT status AS s FROM inbox WHERE recipient_session_id = ? AND instr(text, ?) > 0",
                id,
                marker,
              )?.s === "delivered",
            60_000,
          ).catch((e: Error) => failing("delivery", e))

          return second
        }

        const second = await resumedAfterExit(a, (text) => w.okViaEntry(["send", a, "--", text], { cwd: repo }))

        const worktree = row<{ d: string }>(w, "SELECT directory AS d FROM session WHERE id = ?", a)?.d ?? ""
        const archived = await w.vibest(["archive", a], { cwd: repo, timeoutMs: 60_000 })
        const said = `${archived.stdout}${archived.stderr}`
        expect(archived.code === 0, `vibest archive exited ${archived.code}: ${said}`)
        expect(!(await live(second)), `vibest archive left the terminal ${second} of ${a}: ${said}`)
        expect(
          !(await fs.stat(worktree).then(
            () => true,
            () => false,
          )),
          `vibest archive kept the worktree ${worktree}: ${said}`,
        )

        const hungBeforeReady = async (marker: string) => {
          const known = new Set(rows<{ id: string }>(w, "SELECT id FROM session").map((r) => r.id))
          const starting = run(marker).catch(() => "")
          const deadline = Date.now() + 60_000
          let id: string | undefined
          const stopped: Array<number> = []
          let settledAt = deadline

          while (Date.now() < Math.min(deadline, settledAt)) {
            id ??= rows<{ id: string }>(w, "SELECT id FROM session").find((r) => !known.has(r.id))?.id

            if (id !== undefined && (current(id)?.ready ?? null) !== null) break

            if (id !== undefined) {
              const listed = await w.run(repo, ["ps", "-axo", "pid=,command="], { unlogged: true })

              for (const line of listed.stdout
                .split("\n")
                .filter((l) => l.includes(`vibest-${process.getuid!()}/${id}/`))) {
                const pid = Number(line.trim().split(/\s+/)[0])

                if (stopped.includes(pid)) continue

                try {
                  process.kill(pid, "SIGSTOP")
                  stopped.push(pid)
                  settledAt = Math.min(settledAt, Date.now() + 2_000)
                } catch {}
              }
            }

            await Bun.sleep(20)
          }

          await starting

          if (id === undefined || stopped.length === 0) return undefined
          const tried = id
          await until(
            `${tried}'s start given up or confirmed`,
            () => current(tried)?.ended !== null || current(tried)?.ready !== null,
            180_000,
          ).catch((e: Error) => failing("unconfirmed start", e))

          if (current(tried)?.ready === null) return tried

          for (const pid of stopped)
            try {
              process.kill(pid, "SIGCONT")
            } catch {}

          return undefined
        }

        let b: string | undefined

        for (let attempt = 0; b === undefined && attempt < 5; attempt++) {
          b = await hungBeforeReady(`three-${attempt}`)
        }

        if (b === undefined) throw new Error("every new subagent reported ready before its harness could be stopped")
        const placed = terminalOf(b)
        await until(
          `the terminal ${placed} of ${b}, whose start was never confirmed, closed`,
          async () => !(await live(placed)),
          30_000,
        ).catch((e: Error) => failing("unconfirmed terminal", e))
        expect(
          rows<{ id: string }>(w, `SELECT id FROM ${SESSIONS} s WHERE id = ? AND exited_at IS NOT NULL`, b).length ===
            1,
          `${b} is not recorded as exited`,
        )

        const entry = await w.entryOf(repo)
        expect(entry !== undefined, "no root session")
        const queued = "queued-at-exit"

        const statusOf = (marker: string) =>
          row<{ s: string }>(
            w,
            "SELECT status AS s FROM inbox WHERE recipient_session_id = ? AND instr(text, ?) > 0",
            entry!,
            marker,
          )?.s

        await resumedAfterExit(entry!, (text) => w.ok(["send", entry!, "--", text], { cwd: repo }), {
          before: async () => {
            const harness = current(entry!)!.pid!
            stoppedShell = Number(
              Bun.spawnSync(["ps", "-o", "ppid=", "-p", String(harness)])
                .stdout.toString()
                .trim(),
            )
            process.kill(stoppedShell, "SIGSTOP")
            process.kill(harness, "SIGSTOP")
            await w.ok(["send", entry!, "--", queued], { cwd: repo })
            await Bun.sleep(2_000)
            expect(
              statusOf(queued) === "pending",
              `the message to the stopped ${entry} is ${statusOf(queued)}, not pending`,
            )
          },
          after: async () => {
            await until(
              `the message queued for ${entry} failed at its exit`,
              () => statusOf(queued) === "failed",
              30_000,
            )
            await Bun.sleep(3_000)
            expect(current(entry!)?.ended !== null, `${entry} started again on a message queued before its exit`)
          },
        })
      } finally {
        continueShell()
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "S80",
    title:
      "herdr-core runtime: a message typed into a typed harness keeps the person's draft: with text the person typed through an attached client unsent in the input box, vibest send delivers the message, the draft's text is not erased, and the message arrives",
    run: async (w) => {
      needs("pi", "hc", "python3")
      const prompts: Array<string> = []

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: async (req) => {
          const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
          prompts.push(text(messages.findLast((m) => m.role === "user")))

          return new Response(reply("ok"), { headers: sseHeaders })
        },
      })

      w.ownRuntimes.add("hc")
      await w.stopServer()
      const agentDir = await piDir(w, "pi-typed", `http://127.0.0.1:${server.port}`)
      const core = await isolatedCore(w, agentDir, "hc-typed")
      await fs.mkdir(path.join(w.vibestHome, "plugins"), { recursive: true })
      await fs.writeFile(path.join(w.vibestHome, "plugins", "typed-pi.ts"), typedPiPlugin(w.root))
      const typist = path.join(w.root, "attached-typist.py")
      await fs.writeFile(typist, ATTACHED_TYPIST)
      const terminal = "typed-entry"
      let attached: ReturnType<typeof Bun.spawn> | undefined
      const screen = async () => (await core.hc("read", terminal)).stdout

      const failing = async (what: string, e: Error) => {
        const log = await fs.readFile(`${w.vibestHome}/vibestd.log`, "utf8").catch(() => "")
        throw new Error(
          `${what}: ${e.message}\nthe model saw: ${JSON.stringify(prompts)}\nscreen:\n${await screen()}\nvibestd.log:\n${log.slice(-4000)}`,
        )
      }

      try {
        const repo = await project(w, "hc-typed")
        await w
          .startEntry({
            harness: "typed-pi",
            runtime: "hc",
            cwd: repo,
            env: { PI_CODING_AGENT_DIR: agentDir },
            extra: ["--runtime", "hc"],
            name: terminal,
            hc: { run: core.hc },
            timeoutMs: 60_000,
          })
          .catch((e: Error) => failing("entry", e))
        let entry: string | undefined
        await until(
          "the typed root session ready",
          async () => {
            entry = await w.entryOf(repo)

            if (entry === undefined) return false

            const statuses = await w.json<Record<string, { status: string }>>(["api", "session.status"], {
              cwd: repo,
            })

            const status = statuses[entry]?.status

            return turnSettled(status)
          },
          90_000,
        ).catch((e: Error) => failing("start", e))

        attached = Bun.spawn(["python3", "-I", typist, "a draft the person left S80-DRAFT", "hc", "attach", terminal], {
          env: w.env(core.env),
          stdout: "ignore",
          stderr: "ignore",
        })
        await until("the draft on screen", async () => (await screen()).includes("S80-DRAFT"), 30_000).catch(
          (e: Error) => failing("draft", e),
        )

        await w.ok(["send", entry!, "--", "Reply with exactly: S80-MESSAGE"], { cwd: repo })
        await until("the message at the model", () => prompts.some((p) => p.includes("S80-MESSAGE")), 150_000).catch(
          (e: Error) => failing("delivery", e),
        )
        const after = await screen()
        expect(
          after.includes("S80-DRAFT") || prompts.some((p) => p.includes("S80-DRAFT")),
          `the draft was erased: the model saw ${JSON.stringify(prompts)}\nscreen:\n${after}`,
        )
      } finally {
        attached?.kill()
        server.stop(true)
        await w.stopServer()
        await core.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
