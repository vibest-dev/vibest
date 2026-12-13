import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { ask, heldModel, piDir } from "../fake-model.ts"
import { expect, herdr, needs, row, runId, SESSIONS, until, vibestd, type World } from "../world.ts"
import { curl, dropHerdrSession, project } from "./inbox.ts"

export const piProject = async (w: World, name: string) => {
  needs("pi", "herdr")
  const model = heldModel()
  const session = `${w.herdrSession}-${name}`
  const socket = w.herdrSocket(session)
  const repo = await project(w, name)
  const pi = `PI_CODING_AGENT_DIR=${await piDir(w, `pi-${name}`, model.url)}`
  const env = { PI_CODING_AGENT_DIR: pi.slice("PI_CODING_AGENT_DIR=".length) }
  const startServer = () => w.ok(["server", "start"], { env })
  await w.stopServer()
  await startServer()
  await w.startEntry({
    harness: "pi",
    session,
    cwd: repo,
    env: { PI_CODING_AGENT_DIR: pi.slice("PI_CODING_AGENT_DIR=".length) },
    processEnv: env,
    timeoutMs: 90_000,
  })
  const q = <A>(sql: string, ...args: Array<string | number>) => row<A>(w, sql, ...args)
  const directory = await fs.realpath(repo)
  await until(
    "the root session's conversation",
    () =>
      q<{ c: string | null }>(
        `SELECT s.harness_session_id AS c FROM ${SESSIONS} s JOIN project p ON p.id = s.project_id
          WHERE p.directory = ? AND s.parent_session_id IS NULL AND s.ended_at IS NULL
          ORDER BY s.created_at DESC LIMIT 1`,
        directory,
      )?.c != null,
    60_000,
  )

  const runSub = async (task: string, ...flags: Array<string>) =>
    await runId(
      w,
      { harness: "pi", flags: ["--runtime-session", session, "--env", pi, ...flags], prompt: ask(task) },
      {
        cwd: repo,
        env,
        timeoutMs: 90_000,
      },
    )

  const pane = (id: string) => {
    const runtime = q<{ r: string | null }>(`SELECT runtime AS r FROM ${SESSIONS} s WHERE id = ?`, id)?.r

    return ((JSON.parse(runtime ?? "{}") as { id?: string }).id ?? "").split("/")[1] ?? ""
  }

  const pid = (id: string) => q<{ pid: number | null }>(`SELECT pid FROM ${SESSIONS} s WHERE id = ?`, id)?.pid ?? null

  const executionEnds = (id: string) =>
    q<{ n: number }>("SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome IS NOT NULL", id)?.n ?? 0

  const sent = (id: string) =>
    q<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE ?1 IN (sender_session_id, about_session_id)", id)?.n ?? 0

  const lastEnd = (id: string) => {
    return q<{ status: string; reply: string | null; failure: string | null }>(
      `SELECT outcome AS status, reply, failure FROM execution WHERE session_id = ? AND outcome IS NOT NULL
        ORDER BY ended_at DESC, id DESC LIMIT 1`,
      id,
    )
  }

  const exited = (id: string) =>
    q<{ n: number }>(`SELECT count(*) AS n FROM ${SESSIONS} s WHERE id = ? AND exited_at IS NOT NULL`, id)?.n === 1

  const sendRow = (id: string, message: string) =>
    q<{ id: number; status: string }>(
      "SELECT id, status FROM inbox WHERE recipient_session_id = ? AND sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id) AND text = ? ORDER BY id DESC LIMIT 1",
      id,
      message,
    )

  const notices = (id: string, text: string) =>
    q<{ n: number }>(
      "SELECT count(*) AS n FROM inbox WHERE about_session_id = ? AND sender_type = 'vibest' AND instr(text, ?) > 0",
      id,
      text,
    )?.n ?? 0

  const idle = (id: string) =>
    q<{ id: number }>("SELECT id FROM execution WHERE session_id = ? AND outcome IS NULL", id) === undefined &&
    executionEnds(id) > 0

  const vibestSend = (id: string, message: string) => w.ok(["send", id, "--", message], { cwd: repo, env })
  const log = () => fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(() => "")

  const close = async () => {
    model.stop()
    await dropHerdrSession(w, session)
  }

  return {
    model,
    socket,
    repo,
    env,
    startServer,
    runSub,
    vibestSend,
    pane,
    pid,
    sent,
    executionEnds,
    lastEnd,
    exited,
    sendRow,
    notices,
    idle,
    log,
    close,
  }
}

const recordMs = (evidence: string, id: string, what: string, ms: number) =>
  fs.writeFile(path.join(evidence, `${id}-timing.json`), `${JSON.stringify({ [what]: ms })}\n`)

const killedMidExecution = async (
  w: World,
  evidence: string,
  name: string,
  kill: (p: Awaited<ReturnType<typeof piProject>>, id: string) => Promise<void>,
) => {
  const p = await piProject(w, name)

  try {
    const sub = await p.runSub("held")
    await until("the subagent's execution held", () => p.model.held() > 0, 60_000)
    const message = ask("queued")
    await p.vibestSend(sub, message)
    await until("the send queued", () => p.sendRow(sub, message)?.status === "pending", 15_000)
    await until("the harness reported its pid", () => p.pid(sub) !== null, 30_000)
    const t0 = Date.now()
    await kill(p, sub)
    await until(
      "the exit seen",
      () =>
        p.lastEnd(sub)?.status === "failed" &&
        p.lastEnd(sub)?.failure != null &&
        p.sendRow(sub, message)?.status === "failed" &&
        p.notices(sub, "exited during an execution") === 1 &&
        p.notices(sub, "Not delivered") === 1 &&
        p.notices(sub, "") === 1 &&
        p.exited(sub),
      30_000,
    )
    await recordMs(evidence, name.toUpperCase(), "exitSeenMs", Date.now() - t0)
    expect(p.sent(sub) === 1, `${p.sent(sub)} rows sent by the killed session, not its one notice`)

    return { p, sub }
  } catch (e) {
    await p.close()
    throw e
  }
}

const nothingMoreComesWithin = (ms: number) => Bun.sleep(ms)

const killWindowTries = 5

const checks: ReadonlyArray<Check> = [
  {
    id: "S21",
    covers: ["S8"],
    title:
      "pane killed mid-execution: the execution is failed (the session exited), the queued message failed, the session exited, and the creator gets one notice carrying the exit and the undelivered message, and nothing else; the time it took is recorded",
    run: async (w, evidence) => {
      const { p } = await killedMidExecution(w, evidence, "s21", async (p, id) => {
        await herdr(p.socket, "pane.close", { pane_id: p.pane(id) })
      })

      await p.close()
    },
  },
  {
    id: "S51",
    title:
      "pane killed while the session is idle: the session exited, its completed execution stays completed, and the creator gets exactly one notice that it exited",
    run: async (w) => {
      const p = await piProject(w, "s51")

      try {
        p.model.release()
        const sub = await p.runSub("idle")
        await until("idle", () => p.idle(sub), 60_000)
        await herdr(p.socket, "pane.close", { pane_id: p.pane(sub) })
        await until("the exit seen", () => p.exited(sub) && p.notices(sub, "exited") === 1, 30_000)
        await nothingMoreComesWithin(2_000)
        expect(
          p.executionEnds(sub) === 1 && p.lastEnd(sub)?.status === "succeeded" && p.sent(sub) === 1,
          `executions ${p.executionEnds(sub)}, last ${JSON.stringify(p.lastEnd(sub))}, rows sent ${p.sent(sub)}`,
        )
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S22",
    title:
      "harness killed (kill -9): as S21, the notice shows the last lines of its pane, and vibest then closes that pane",
    run: async (w, evidence) => {
      let pane = ""

      const { p, sub } = await killedMidExecution(w, evidence, "s22", async (p, id) => {
        pane = p.pane(id)
        process.kill(p.pid(id)!, "SIGKILL")
      })

      try {
        const panes = async () => (await herdr(p.socket, "pane.list", {})).panes as Array<{ pane_id: string }>
        expect(p.notices(sub, "Its terminal shows") === 1, "the exit notice does not show the terminal's last lines")
        await until(
          `pane ${pane} closed after its harness was killed`,
          async () => !(await panes()).some((x) => x.pane_id === pane),
          30_000,
        )
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S23",
    covers: ["S8"],
    title:
      "vibestd restarted mid-execution: (a) restart while held, then release; (b) kill -9 vibestd right after the execution end is logged; both: exactly one completed execution that points at its report and sends nothing",
    run: async (w) => {
      const p = await piProject(w, "s23")

      try {
        const one = async (sub: string, what: string) => {
          await until(
            `${what}: one completed execution`,
            () => p.executionEnds(sub) === 1 && p.lastEnd(sub)?.status === "succeeded",
            60_000,
          )
          await nothingMoreComesWithin(3_000)
          expect(
            p.executionEnds(sub) === 1 && p.sent(sub) === 0,
            `${what}: ${p.executionEnds(sub)} execution ends, ${p.sent(sub)} rows sent`,
          )
          const end = p.lastEnd(sub)!
          expect(end.reply !== null, `${what}: execution ${JSON.stringify(end)}`)
        }

        const a = await p.runSub("a")
        await until("(a) held", () => p.model.held() > 0, 60_000)
        const restart = await w.tty(["server", "restart"], "y\n", { cwd: p.repo, env: p.env, timeoutMs: 60_000 })
        expect(restart.code === 0, `vibest server restart exited ${restart.code}: ${restart.stderr}${restart.stdout}`)
        p.model.releaseOne()
        await one(a, "(a)")
        const b = await p.runSub("b")
        await until("(b) held", () => p.model.held() > 0, 60_000)
        const from = (await p.log()).length
        p.model.releaseOne()
        await until(
          "(b) execution end logged",
          async () => (await p.log()).slice(from).includes(`execution end ${b}`),
          30_000,
        )
        const pid = await w.serverPid()
        await w.killServer(pid)
        await p.startServer()
        await one(b, "(b)")
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S24",
    title:
      "vibestd killed (kill -9) after a take the harness never accepted (the Pi subagent and its pane's shell are stopped, so the shell keeps no job control over it, and curl takes for it): the take opens no execution; the next vibestd ends the claim in a not_started execution, leaves the row delivering with one notice, and does not deliver it again",
    run: async (w) => {
      const p = await piProject(w, "s24")
      let shell: number | undefined
      let stopped: number | undefined

      try {
        p.model.release()
        const sub = await p.runSub("first")
        await until("idle", () => p.idle(sub), 60_000)
        const harness = p.pid(sub) ?? undefined
        expect(harness !== undefined, "the subagent has no pid")
        shell = Number(
          Bun.spawnSync(["ps", "-o", "ppid=", "-p", String(harness)])
            .stdout.toString()
            .trim(),
        )
        process.kill(shell, "SIGSTOP")
        stopped = harness
        process.kill(harness!, "SIGSTOP")
        const message = ask("cut")
        await p.vibestSend(sub, message)
        const projectId = row<{ p: string }>(w, `SELECT project_id AS p FROM ${SESSIONS} s WHERE id = ?`, sub)!.p
        const taken = await curl(w, "/api/inbox/take", { entryId: sub, projectId }, "pi")
        expect(taken.status === 200, `take answered ${taken.status}: ${JSON.stringify(taken.body)}`)
        expect(p.sendRow(sub, message)?.status === "delivering", "the taken row is not delivering")

        const open = row<{ id: number }>(w, "SELECT id FROM execution WHERE session_id = ? AND outcome IS NULL", sub)
        expect(open === undefined, `the take opened execution ${JSON.stringify(open)}`)
        await w.killServer(await w.serverPid())
        await p.startServer()
        await until(
          "the claim ends in a not_started execution that holds its row",
          () =>
            JSON.stringify(
              row<{ o: string | null; held: number }>(
                w,
                `SELECT t.outcome AS o, (SELECT count(*) FROM inbox m WHERE m.recipient_session_id = t.session_id
                  AND m.recipient_execution_id = t.id AND m.status = 'delivering') AS held
                  FROM execution t WHERE t.session_id = ? ORDER BY t.id DESC LIMIT 1`,
                sub,
              ),
            ) === JSON.stringify({ o: "not_started", held: 1 }),
          60_000,
        )
        await until(
          "the execution notice arrives",
          () => p.sendRow(sub, message)?.status === "delivering" && p.notices(sub, "did not start the execution") === 1,
          30_000,
        )
        await Bun.sleep(3_000)
        expect(p.sendRow(sub, message)?.status === "delivering", "the unaccepted row moved again")
        expect(p.notices(sub, "was not delivered") === 0, "unexpected was-not-delivered notice")
        expect(p.notices(sub, "did not start the execution") === 1, "more than one notice")

        const copies = row<{ n: number }>(
          w,
          "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id) AND text = ?",
          sub,
          message,
        )

        expect(copies?.n === 1, `the row exists ${copies?.n} times`)
      } finally {
        if (stopped !== undefined) process.kill(stopped, "SIGCONT")

        if (shell !== undefined) process.kill(shell, "SIGCONT")
        await p.close()
      }
    },
  },
  {
    id: "S25",
    title:
      "herdr hands over to a new server: the reset reconcile runs, a pane closed after it is seen exited (the time it took is recorded), and a send to another idle subagent is delivered",
    run: async (w, evidence) => {
      const p = await piProject(w, "s25")

      try {
        p.model.release()
        const gone = await p.runSub("gone")
        const kept = await p.runSub("kept")
        await until("both idle", () => p.idle(gone) && p.idle(kept), 90_000)
        const from = (await p.log()).length
        await herdr(p.socket, "server.live_handoff", {})
        await until("the reset reconcile", async () => /reconcile herdr\b/.test((await p.log()).slice(from)), 30_000)
        const t0 = Date.now()
        await herdr(p.socket, "pane.close", { pane_id: p.pane(gone) })
        await until("the closed pane exited", () => p.exited(gone), 10_000)
        await recordMs(evidence, "S25", "closeSeenMs", Date.now() - t0)
        const message = ask("after")
        await p.vibestSend(kept, message)
        await until("the send delivered", () => p.sendRow(kept, message)?.status === "delivered", 30_000)
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S28",
    title:
      "vibestd killed (kill -9) while a subagent's start has no terminal yet: the next vibestd ends it launch_failed with one notice to its creator; the session is not archived and keeps its worktree",
    run: async (w) => {
      const p = await piProject(w, "s28")

      try {
        p.model.release()

        const startTerminal = (id: string) =>
          row<{ t: string; ended: number }>(
            w,
            `SELECT coalesce(terminal, '') AS t, ended_at IS NOT NULL AS ended
            FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1`,
            id,
          )

        let sub = ""

        for (let attempt = 1; sub === "" && attempt <= killWindowTries; attempt++) {
          const vibestd = await w.serverPid()
          const id = await p.runSub(`cut${attempt}`)
          const now = startTerminal(id)

          if (now?.t === "" && now.ended === 0) {
            await w.killServer(vibestd)
            sub = id
          } else await until(`${id} idle`, () => p.idle(id), 60_000)
        }

        expect(sub !== "", "every try opened its terminal before vibestd could be killed")
        const worktree = row<{ d: string }>(w, "SELECT directory AS d FROM session WHERE id = ?", sub)?.d ?? ""
        expect(worktree !== "", `no worktree recorded for ${sub}`)
        await p.startServer()
        await until("the cut-off start's notice", () => p.notices(sub, "never finished starting") === 1, 30_000)

        const end = row<{ reason: string }>(
          w,
          "SELECT end_reason AS reason FROM process WHERE session_id = ? AND end_reason != 'superseded'",
          sub,
        )

        expect(end?.reason === "launch_failed", `its process ended ${end?.reason}`)

        const text =
          row<{ c: string }>(
            w,
            "SELECT text AS c FROM inbox WHERE about_session_id = ? AND sender_type = 'vibest'",
            sub,
          )?.c ?? ""

        const kept = await fs.stat(worktree).then(
          () => true,
          () => false,
        )

        expect(kept && text.includes("its worktree is kept"), `worktree ${kept ? "kept" : "removed"}, notice: ${text}`)

        const archivedRow = row<{ ended: number }>(
          w,
          "SELECT ended_at IS NOT NULL AS ended FROM session WHERE id = ?",
          sub,
        )

        expect(archivedRow?.ended === 0, `${sub} was archived`)
        await nothingMoreComesWithin(2_000)
        expect(p.notices(sub, "never finished starting") === 1, "more than one notice")
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S29",
    title:
      "vibestd killed (kill -9) as soon as a subagent's terminal is placed: its task is in the launch argv, so the model is asked it once and it is the input of one execution, which ends; it sends nothing when it completed, and one notice to its creator when the harness's reports fell in the outage",
    run: async (w) => {
      const p = await piProject(w, "s29")

      try {
        const vibestd = await w.serverPid()
        const sub = await p.runSub("t1")

        const placed = () =>
          row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM process WHERE session_id = ? AND coalesce(terminal, '') != ''",
            sub,
          )?.n === 1

        for (const deadline = Date.now() + 60_000; !placed(); await Bun.sleep(1))
          expect(Date.now() < deadline, `${sub}: its terminal never opened`)
        await w.killServer(vibestd)
        await p.startServer()
        p.model.release()
        await until("its one execution ended", () => p.executionEnds(sub) === 1, 60_000)
        await nothingMoreComesWithin(3_000)
        expect(p.executionEnds(sub) === 1, `${p.executionEnds(sub)} executions ended`)
        expect(p.model.asked("t1") === 1, `the task was asked ${p.model.asked("t1")} times`)
        const told = p.lastEnd(sub)?.status === "succeeded" ? 0 : 1
        expect(p.sent(sub) === told, `${p.sent(sub)} rows sent by the session, outcome ${p.lastEnd(sub)?.status}`)

        const input = row<{ n: number }>(
          w,
          `SELECT count(*) AS n FROM event e
            JOIN inbox i ON i.recipient_session_id = e.aggregate_id AND i.id = e.data ->> '$.messageId'
            JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id
            WHERE e.aggregate_id = ? AND e.type = 'session.inbox.delivered.1' AND e.data ->> '$.recipientExecutionId' IS NOT NULL`,
          sub,
        )?.n

        expect(input === 1, `the task is the input of ${input} executions`)
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S29-stopped",
    title:
      "vibestd stopped (SIGTERM, as a system shutdown sends) as soon as a subagent's terminal is placed: the stop leaves its harness running in that terminal, so the model is asked the task once, one execution ends, and it is still the session's first process",
    run: async (w) => {
      const p = await piProject(w, "s29s")

      try {
        const sub = await p.runSub("t1")

        const placed = () =>
          row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM process WHERE session_id = ? AND coalesce(terminal, '') != ''",
            sub,
          )?.n === 1

        for (const deadline = Date.now() + 60_000; !placed(); await Bun.sleep(1))
          expect(Date.now() < deadline, `${sub}: its terminal never opened`)
        await w.stopServer()
        await p.startServer()
        p.model.release()
        await until("its one execution ended", () => p.executionEnds(sub) === 1, 60_000)
        await nothingMoreComesWithin(3_000)
        expect(p.executionEnds(sub) === 1, `${p.executionEnds(sub)} executions ended`)
        expect(p.model.asked("t1") === 1, `the task was asked ${p.model.asked("t1")} times`)

        const processes = row<{ n: number; ended: number }>(
          w,
          "SELECT count(*) AS n, count(ended_at) AS ended FROM process WHERE session_id = ?",
          sub,
        )

        expect(
          processes?.n === 1 && processes.ended === 0,
          `${sub} has ${processes?.n} processes, ${processes?.ended} ended`,
        )
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S30",
    title:
      "vibest archive cut off after its mark (vibestd killed with the session's ended_at set, its process not ended): the next vibestd closes the tab and ends the process archived, keeping the worktree; vibest archive then removes it",
    run: async (w) => {
      const p = await piProject(w, "s30")

      try {
        p.model.release()

        const marked = (id: string) =>
          row<{ e: number | null }>(w, "SELECT ended_at AS e FROM session WHERE id = ?", id)?.e != null

        const processEnded = (id: string) =>
          row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM process WHERE session_id = ? AND ended_at IS NOT NULL AND end_reason != 'superseded'",
            id,
          )?.n === 1

        let sub = ""
        let pane = ""
        let worktree = ""

        for (let attempt = 1; sub === "" && attempt <= killWindowTries; attempt++) {
          const id = await p.runSub(`archived${attempt}`)
          await until(`${id} idle`, () => p.idle(id), 90_000)
          const tab = p.pane(id)
          const dir = row<{ d: string }>(w, "SELECT directory AS d FROM session WHERE id = ?", id)?.d ?? ""
          expect(tab !== "" && dir !== "", `no pane or worktree recorded for ${id}`)
          const vibestd = await w.serverPid()
          const archiving = w.vibest(["archive", id], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })

          for (const deadline = Date.now() + 60_000; !marked(id); await Bun.sleep(1))
            expect(Date.now() < deadline, `${id}: vibest archive never set its mark`)
          await w.killServer(vibestd)
          await archiving

          if (!processEnded(id)) [sub, pane, worktree] = [id, tab, dir]
          await p.startServer()
        }

        expect(sub !== "", "every try finished the archive before vibestd was killed")

        const ended = () =>
          row<{ reason: string }>(
            w,
            "SELECT end_reason AS reason FROM process WHERE session_id = ? AND end_reason != 'superseded'",
            sub,
          )?.reason

        await until("its process ended", () => ended() !== undefined, 30_000)
        expect(ended() === "archived", `its process ended ${ended()}`)
        const panes = (await herdr(p.socket, "pane.list", {})).panes as Array<{ pane_id: string }>
        expect(!panes.some((x) => x.pane_id === pane), `pane ${pane} is still open`)

        const exists = () =>
          fs.stat(worktree).then(
            () => true,
            () => false,
          )

        expect(await exists(), `the worktree ${worktree} was removed`)
        expect(p.notices(sub, "") === 0, "a notice for a clean finish")
        await w.ok(["archive", sub], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })
        expect(!(await exists()), `vibest archive kept the worktree ${worktree}`)
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S32",
    title:
      "Send repeated over vibest.sock with one request id (as vibest send retries a lost answer): the same answer, one row, one delivery, the task asked once and two executions",
    run: async (w) => {
      const p = await piProject(w, "s32")

      try {
        p.model.release()
        const sub = await p.runSub("first")
        await until("idle", () => p.idle(sub), 60_000)
        const message = ask("again")

        const send = async () => {
          const reply = await vibestd(w, p.repo, "POST", `/api/session/${sub}/send`, {
            text: message,
            requestId: "6f1c2a3e-8b7d-4c5a-9e10-2d3f4a5b6c7d",
          })

          if ("error" in reply) throw new Error(`/api/session/${sub}/send: ${JSON.stringify(reply.error)}`)

          return reply.result
        }

        const first = await send()
        const second = await send()
        expect(
          JSON.stringify(first) === JSON.stringify(second) && JSON.stringify(first).includes(sub),
          `answers ${JSON.stringify(first)} and ${JSON.stringify(second)}`,
        )
        await until("delivered", () => p.sendRow(sub, message)?.status === "delivered", 30_000)
        await until("its second execution", () => p.executionEnds(sub) === 2 && p.idle(sub), 60_000)
        await nothingMoreComesWithin(2_000)

        const rows = row<{ n: number }>(
          w,
          "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id)",
          sub,
        )?.n

        expect(rows === 1, `${rows} send rows`)
        expect(p.model.asked("again") === 1, `the message was asked ${p.model.asked("again")} times`)
        expect(
          p.executionEnds(sub) === 2 && p.sent(sub) === 0,
          `${p.executionEnds(sub)} execution ends, ${p.sent(sub)} rows sent`,
        )
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S27",
    title:
      "archive with a process working in the worktree: the worktree is kept and the reason names the process; the time archive took is recorded",
    run: async (w, evidence) => {
      const p = await piProject(w, "s27")
      let processOutsideThePane: ReturnType<typeof Bun.spawn> | undefined

      try {
        p.model.release()
        const sub = await p.runSub("archive")
        await until("the subagent idle", () => p.idle(sub), 90_000)
        const worktree = row<{ d: string }>(w, "SELECT directory AS d FROM session WHERE id = ?", sub)?.d ?? ""
        expect(worktree !== "", `no worktree recorded for ${sub}`)
        processOutsideThePane = Bun.spawn(["sleep", "120"], { cwd: worktree, stdio: ["ignore", "ignore", "ignore"] })
        const t0 = Date.now()
        const out = await w.vibest(["archive", sub], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })
        await recordMs(evidence, "S27", "archiveMs", Date.now() - t0)
        const said = `${out.stdout}${out.stderr}`
        expect(
          said.includes(String(processOutsideThePane.pid)),
          `archive does not name process ${processOutsideThePane.pid}: ${said}`,
        )
        expect(
          await fs.stat(worktree).then(
            () => true,
            () => false,
          ),
          `the worktree ${worktree} was removed while process ${processOutsideThePane.pid} used it`,
        )
        const send = await w.vibest(["send", sub, "--", "more"], { cwd: p.repo, env: p.env })
        expect(
          send.code !== 0 && `${send.stdout}${send.stderr}`.includes("archived"),
          `send after archive: ${send.stdout}${send.stderr}`,
        )
      } finally {
        processOutsideThePane?.kill()
        await p.close()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
