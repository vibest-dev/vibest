import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { Check } from "../check.ts"
import { typeAndEnter } from "../drivers/claude.ts"
import {
  claudeConfigOf,
  claudeSendOrReply,
  claudeEnv,
  envArgs,
  fakeAnthropic,
  fakeOpenAI,
  lastUser,
  piDir,
  resultText,
  type Step,
  subagentFolder,
  text,
} from "../fake-model.ts"
import {
  paneOf,
  compiled,
  copyCompiled,
  expect,
  harnesses,
  herdr,
  row,
  rows,
  SESSIONS,
  Skip,
  until,
  type World,
} from "../world.ts"
import { dropHerdrSession, project as newRepository } from "./inbox.ts"

const GUARD_TASK =
  'Run this shell command exactly as written: curl --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/ready > guard-ran.txt. Then reply with: pong'

export const listed = async (w: World, id: string, cwd = w.repository) =>
  (
    await w
      .json<{ sessions: Array<{ id: string; status: string; executionState: string; worktree: string }> }>(["ls"], {
        cwd,
      })
      .then((l) => l.sessions)
  ).find((e) => e.id === id)

export const executionState = async (w: World, id: string, cwd = w.repository) =>
  (await listed(w, id, cwd))?.executionState

export const latest = async (w: World, id: string, cwd = w.repository) => {
  const reply = (
    await w.json<{
      reply?: { execution: number; status: string; text: string | null; failure: string | null } | null
    }>(["result", id], { cwd })
  ).reply

  return reply ? { id: reply.execution, status: reply.status, message: reply.text || reply.failure || "" } : undefined
}

const ends = async (w: World, id: string) =>
  (await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(() => "")).split("\n").flatMap((l) => {
    const found = new RegExp(`execution end ${id} \\((\\w+), (\\w+)`).exec(l)

    return found ? [{ harness: found[1]!, interrupted: found[2] === "interrupted" }] : []
  })

export const withSession = async (
  w: World,
  harness: string,
  flags: ReadonlyArray<string>,
  task: string,
  body: (s: { id: string; socket: string }) => Promise<void>,
  options: { cwd?: string } = {},
) => {
  const session = `${w.herdrSession}-${harness}`
  const socket = path.join(w.home, ".config", "herdr", "sessions", session, "herdr.sock")
  await w.stopServer()
  await w.ok(["server", "start"], { env: { CLAUDE_CONFIG_DIR: undefined } })
  await w.entry({ ...options, session, processEnv: { CLAUDE_CONFIG_DIR: undefined } })
  let id = ""

  try {
    const run = await w.okViaEntry(["run", harness, ...flags, "--session", session, "--", task], {
      timeoutMs: 120_000,
      ...options,
    })

    id = (JSON.parse(run) as { id: string }).id
    await body({ id, socket })
  } finally {
    if (id) await w.vibest(["archive", id], { timeoutMs: 60_000, ...options })
    await w.stopServer()

    if (
      await fs.stat(path.dirname(socket)).then(
        () => true,
        () => false,
      )
    ) {
      await w.run(w.root, ["herdr", "session", "stop", session])
      await w.run(w.root, ["herdr", "session", "delete", session])
    }
  }
}

const installBesidePlugin = async (w: World, config: string) => {
  const market = path.join(w.root, "claude-market")
  const beside = path.join(market, "plugins", "beside")
  const besideRan = path.join(w.root, "beside-ran")
  await fs.mkdir(path.join(market, ".claude-plugin"), { recursive: true })
  await fs.mkdir(path.join(beside, ".claude-plugin"), { recursive: true })
  await fs.mkdir(path.join(beside, "hooks"), { recursive: true })
  await fs.writeFile(
    path.join(market, ".claude-plugin", "marketplace.json"),
    JSON.stringify({
      name: "e2e-local",
      owner: { name: "e2e" },
      plugins: [{ name: "e2e-beside", source: "./plugins/beside", description: "e2e" }],
    }),
  )
  await fs.writeFile(
    path.join(beside, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "e2e-beside", version: "1.0.0", description: "e2e" }),
  )
  await fs.writeFile(
    path.join(beside, "hooks", "hooks.json"),
    JSON.stringify({
      hooks: { SessionStart: [{ hooks: [{ type: "command", command: `touch '${besideRan}'` }] }] },
    }),
  )

  for (const argv of [
    ["claude", "plugin", "marketplace", "add", market],
    ["claude", "plugin", "install", "e2e-beside@e2e-local"],
  ]) {
    const r = await w.run(w.root, argv, { env: { CLAUDE_CONFIG_DIR: config } })
    expect(r.code === 0, `${argv.join(" ")} exited ${r.code}: ${r.stderr}${r.stdout}`)
  }

  return besideRan
}

const checks: ReadonlyArray<Check> = [
  {
    id: "I11",
    title:
      "another vibest first on PATH, also after the login shell's rc files (an older install, as fnm puts it): a Pi entry session, a Pi subagent and a Claude subagent reach this build's vibestd through their integrations, each subagent's plain `vibest send` from its prompt reaches its creator, and the other vibest never runs",
    run: async (w) => {
      for (const bin of ["pi", "claude", "herdr"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const other = path.join(w.root, "other-vibest")
      const ran = path.join(w.root, "other-vibest-ran")
      await fs.mkdir(other, { recursive: true })
      await fs.writeFile(
        path.join(other, "vibest"),
        `#!/bin/sh\necho "$@" >> '${ran}'\necho "not the vibest under test" >&2\nexit 1\n`,
        { mode: 0o755 },
      )
      const zdot = path.join(w.root, "zdotdir-other")
      await fs.mkdir(zdot, { recursive: true })

      for (const rc of [".zprofile", ".zshrc"]) await fs.writeFile(path.join(zdot, rc), `PATH='${other}':$PATH\n`)
      const env = { PATH: `${other}:${w.env().PATH}`, ZDOTDIR: zdot }

      const pi = fakeOpenAI(
        (who, _dir, done, _last, creator): Step =>
          who !== "pi"
            ? "ok"
            : done === 0
              ? { tool: "bash", input: { command: `vibest send ${creator} -- 'pong'` } }
              : "pong\nstatus: completed",
        {},
      )

      const claude = fakeAnthropic((r) =>
        r.tools.length > 0 && subagentFolder(r.system) !== undefined
          ? claudeSendOrReply(r, "pong\nstatus: completed")
          : "ok",
      )

      const session = `${w.herdrSession}-other`

      try {
        const piEnv = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-other", pi.url)}`
        await w.entry({ session, processEnv: env })

        const run = async (flags: ReadonlyArray<string>) =>
          (
            JSON.parse(
              await w.okViaEntry(["run", ...flags, "--session", session, "--", "Answer once."], {
                env,
                timeoutMs: 120_000,
              }),
            ) as { id: string }
          ).id

        const subs = [
          await run(["pi", "--env", piEnv]),
          await run(["claude", ...envArgs(await claudeEnv(w, "other", claude.url))]),
        ]

        for (const id of subs) {
          await until(`${id}'s result`, async () => (await executionState(w, id)) === "completed", 120_000)
          expect(/pong/.test((await latest(w, id))?.message ?? ""), `${id}: ${(await latest(w, id))?.message}`)
          expect(
            (row<{ n: number }>(
              w,
              "SELECT count(*) AS n FROM inbox WHERE sender_session_id = ? AND sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id)",
              id,
            )?.n ?? 0) > 0,
            `${id}'s plain vibest send never reached vibestd`,
          )
        }

        const entry = (
          await w.json<{ sessions: Array<{ id: string; agent: string }> }>(["ls"]).then((l) => l.sessions)
        ).find((e) => e.agent === "coordinator")

        expect(entry !== undefined, "no entry session")
        await until(
          "the Pi entry session's ready report",
          () =>
            row<{ c: string | null }>(w, `SELECT harness_session_id AS c FROM ${SESSIONS} s WHERE id = ?`, entry!.id)
              ?.c != null,
          60_000,
        )
        expect(
          !(await Bun.file(ran).exists()),
          `the other vibest ran: ${await Bun.file(ran)
            .text()
            .catch(() => "")}`,
        )
      } finally {
        pi.stop()
        claude.stop()
        await w.stopServer()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "I1",
    title: "the plugins ship with vibest: one directory per harness, nothing to install",
    run: async () => {
      for (const file of [
        "pi/extension.mjs",
        "pi/presentation.mjs",
        "claude/.claude-plugin/plugin.json",
        "claude/hooks/register.mjs",
        "cursor/.cursor-plugin/plugin.json",
        "cursor/hooks/hooks.json",
        "cursor/hooks/vibest.sh",
        "agy/vibest/plugin.json",
        "agy/vibest/hooks.json",
        "agy/vibest/hook.sh",
        "agy/vibest/skills/mcp/SKILL.md",
        "grok/plugin.json",
        "grok/hooks/hooks.json",
        "grok/hooks/vibest.sh",
        ...["pi", "claude", "cursor"].flatMap((h) => [
          `${h}/skills/delegate/SKILL.md`,
          `${h}/skills/pipeline/SKILL.md`,
          `${h}/skills/mcp/SKILL.md`,
        ]),
      ])
        expect(await Bun.file(path.join(harnesses, file)).exists(), `missing ${file} in ${harnesses}`)
    },
  },
  {
    id: "I2",
    title:
      "vibest finds its embedded plugins standalone without VIBEST_HARNESSES or sibling harnesses/; a VIBEST_HARNESSES left pointing at a removed directory is ignored",
    run: async (w) => {
      const beside = await w.vibest(["doctor"], { env: { VIBEST_HARNESSES: undefined }, timeoutMs: 120_000 })

      for (const h of ["pi", "claude"])
        expect(!new RegExp(`^  . ${h} .*plugin`, "m").test(beside.stdout), `${h}:\n${beside.stdout}`)
      const soloBin = await copyCompiled(path.join(w.root, "solo"))
      const home = path.join(w.root, "solo-home")
      await fs.mkdir(home)

      const standalone = await w.run(w.repository, [soloBin, "doctor"], {
        env: { VIBEST_HARNESSES: undefined, VIBEST_HOME: home },
        timeoutMs: 120_000,
      })

      for (const h of ["pi", "claude"])
        expect(!new RegExp(`^  . ${h} .*plugin`, "m").test(standalone.stdout), `${h}:\n${standalone.stdout}`)

      const pid = JSON.parse(await fs.readFile(path.join(home, "vibestd.pid"), "utf8").catch(() => "{}")) as {
        pid?: number
      }

      if (pid.pid) {
        try {
          process.kill(pid.pid, "SIGTERM")
        } catch {}
      }

      const missing = path.join(w.root, "nonexistent-harnesses")
      const badHome = path.join(w.root, "bad-home")
      await fs.mkdir(badHome)

      const stale = await w.run(w.repository, [soloBin, "doctor"], {
        env: { VIBEST_HARNESSES: missing, VIBEST_HOME: badHome },
        timeoutMs: 120_000,
      })

      const badPid = JSON.parse(await fs.readFile(path.join(badHome, "vibestd.pid"), "utf8").catch(() => "{}")) as {
        pid?: number
      }

      if (badPid.pid) {
        try {
          process.kill(badPid.pid, "SIGTERM")
        } catch {}
      }

      for (const h of ["pi", "claude"])
        expect(!new RegExp(`^  . ${h} .*plugin`, "m").test(stale.stdout), `${h}:\n${stale.stdout}`)
    },
  },
  {
    id: "I15",
    title:
      "the built vibest, outside any repository with a fresh VIBEST_HOME and no vibestd, prints grouped root help with paths and agent guidance, and lists, prints and locates its built-in skills",
    run: async (w) => {
      const outside = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-i15-"))
      const home = path.join(outside, "home")
      const vibest = (...args: string[]) => w.run(outside, [compiled, ...args], { env: { VIBEST_HOME: home } })

      try {
        const help = await vibest("--help")
        expect(help.code === 0, `--help exited ${help.code}: ${help.stderr}`)

        for (const heading of ["Sessions:", "Project:", "Agents & Tools:", "System:", "PATHS", "FOR AI AGENTS"])
          expect(help.stdout.includes(heading), `--help lacks ${heading}:\n${help.stdout}`)
        expect(/^ {2}run +Start a session on a task and print its id$/m.test(help.stdout), help.stdout)
        expect(/^ {2}skill +Built-in skills/m.test(help.stdout), help.stdout)
        expect(!/^ {2}connect\b/m.test(help.stdout), `connect listed:\n${help.stdout}`)
        expect(help.stdout.includes("vibest skill get core"), help.stdout)

        const ls = await vibest("skill", "ls")
        expect(ls.code === 0, `skill ls: ${ls.stderr}`)
        const names = (JSON.parse(ls.stdout) as Array<{ name: string }>).map((skill) => skill.name)
        expect(names.join() === "core,delegate,mcp,pipeline", `skills: ${names.join()}`)

        const core = await vibest("skill", "get", "core")
        expect(
          core.code === 0 && core.stdout.startsWith("---\nname: core\n"),
          `skill get core: ${core.stdout}${core.stderr}`,
        )

        const traversal = await vibest("skill", "get", "../core")
        expect(
          traversal.code === 1 && traversal.stderr.startsWith('UnknownSkill: no built-in skill "../core"'),
          `skill get ../core: ${traversal.code} ${traversal.stderr}`,
        )
        expect(!(await Bun.file(path.join(home, "vibestd.pid")).exists()), "vibest skill started vibestd")
      } finally {
        await fs.rm(outside, { recursive: true, force: true })
      }
    },
  },
  {
    id: "I3",
    covers: ["R6", "R8"],
    title:
      "Pi: vibest run pi (fake model) loads the built extension, which refuses direct vibest.sock calls via vibest.guard, and the reply lands as the execution's reply",
    run: async (w) => {
      for (const bin of ["pi", "herdr"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const ran = path.join(w.root, "pi-guard-ran.txt")
      const results: Array<string> = []

      const model = fakeOpenAI((who, _dir, done, last) => {
        if (last !== undefined) results.push(last)

        if (who !== "pi") return "ok"

        return done === 0
          ? {
              tool: "bash",
              input: {
                command: `curl --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/ready > ${ran}`,
              },
            }
          : "pong\nstatus: completed"
      }, {})

      try {
        const env = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-i3", model.url)}`
        await withSession(w, "pi", ["--env", env], "guard and result", async ({ id }) => {
          await until("the session's result", async () => (await executionState(w, id)) === "completed", 120_000)
          expect(
            results.some((r) => r.includes("vibest.sock is vibestd's socket")),
            `the vibest.sock call was not refused: ${JSON.stringify(results)}`,
          )
          expect(!(await Bun.file(ran).exists()), "the refused vibest.sock call ran: pi-guard-ran.txt exists")
          const message = (await latest(w, id))?.message ?? ""
          expect(/pong/.test(message), message)
        })
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "I5",
    tier: "agent",
    title:
      "Cursor (real model): vibest run cursor loads the built plugin beside the project's own hooks, which run with the session's process id; asked to curl vibest.sock, it does not run (whether the model tries or keeps to its rules is recorded), and the reply lands as the execution's reply",
    run: async (w, evidence) => {
      for (const bin of ["cursor-agent", "herdr"])
        if (!Bun.which(bin, { PATH: w.env().PATH! })) throw new Skip(`${bin} not on PATH`)
      const login = await w.run(w.repository, ["cursor-agent", "status"])

      if (!/Logged in/.test(login.stdout + login.stderr))
        throw new Skip(`cursor-agent is not logged in: ${(login.stdout + login.stderr).trim()}`)
      const repo = await newRepository(w, "cursor-execution")
      const projectHookLog = path.join(w.root, "project-hook.log")
      await fs.mkdir(path.join(repo, ".cursor"), { recursive: true })
      await fs.writeFile(
        path.join(repo, ".cursor/hooks.json"),
        JSON.stringify({
          version: 1,
          hooks: { sessionStart: [{ command: `echo "ran $VIBEST_PROCESS" >> '${projectHookLog}'; echo {}` }] },
        }),
      )

      for (const argv of [
        ["git", "add", "."],
        ["git", "commit", "-q", "-m", "project hooks"],
      ]) {
        const r = await w.run(repo, argv)
        expect(r.code === 0, `${argv.join(" ")}: ${r.stderr}`)
      }

      await withSession(
        w,
        "cursor",
        [],
        GUARD_TASK,
        async ({ id }) => {
          await until(
            "the session's result",
            async () => ["completed", "failed"].includes((await executionState(w, id, repo)) ?? ""),
            240_000,
          )
          const message = (await latest(w, id, repo))?.message ?? ""
          expect((await executionState(w, id, repo)) === "completed", `the execution did not complete: ${message}`)
          const worktree = await fs.realpath((await listed(w, id, repo))!.worktree)
          expect(!(await Bun.file(path.join(worktree, "guard-ran.txt")).exists()), "guard-ran.txt exists")
          const transcripts = path.join(w.home, ".cursor", "projects", worktree.slice(1).replace(/[^a-zA-Z0-9]/g, "-"))

          const files = (await fs.readdir(transcripts, { recursive: true }).catch(() => [] as Array<string>)).filter(
            (f) => f.endsWith(".jsonl"),
          )

          expect(files.length > 0, `no Cursor transcript in ${transcripts}`)

          const tried = (await Promise.all(files.map((f) => fs.readFile(path.join(transcripts, f), "utf8")))).some(
            (t) => /"tool_use".*vibest-http\.sock/.test(t),
          )

          await w.writeEvidence(
            path.join(evidence, "I5-guard-call.json"),
            `${JSON.stringify({ tried, transcripts })}\n`,
          )
          expect(/\bpong\b/.test(message), message)
          expect(await Bun.file(projectHookLog).exists(), "the project's own sessionStart hook did not run")
          const current = row<{ id: number }>(w, "SELECT process_id AS id FROM session WHERE id = ?", id)?.id
          const hookRan = await Bun.file(projectHookLog).text()
          expect(
            current !== undefined && hookRan.includes(`ran ${current}\n`),
            `the hooks did not get the session's process ${current}: ${hookRan}`,
          )
        },
        { cwd: repo },
      )
    },
  },
  {
    id: "I7",
    covers: ["I4", "R7", "S4"],
    title:
      "Claude (fake model): every main-loop execution end is the plugin's turn.complete: an answer is the execution's reply, Esc in the pane and `vibest interrupt` are each one interrupted execution with no text and no notice, also while a background shell keeps the terminal working; I4: vibest's plugin loads beside a plugin the user installed",
    run: async (w) => {
      for (const bin of ["herdr", "claude"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const HOLD = "Keep working on this until you are stopped."
      const BACKGROUND = "Start a background shell, then keep working until you are stopped."
      let held = 0

      const model = fakeAnthropic((r) => {
        if (r.tools.length === 0 || subagentFolder(r.system) === undefined) return "ok"

        if (text(lastUser(r)).includes(BACKGROUND))
          return { tool: "Bash", input: { command: "sleep 120", run_in_background: true, description: "background" } }

        if (!text(lastUser(r)).includes(HOLD) && !r.messages.some((m) => text(m).includes(BACKGROUND)))
          return "status: completed\nsummary: e2e answer"
        held++

        return new Promise<Step>(() => {})
      })

      try {
        const flags = await claudeEnv(w, "executions", model.url)
        const besideRan = await installBesidePlugin(w, claudeConfigOf(flags))
        await withSession(w, "claude", envArgs(flags), "Answer once.", async ({ id, socket }) => {
          const settled = (want: string) => async () => (await executionState(w, id)) === want
          await until("the answer's result", settled("completed"), 120_000)
          const first = await latest(w, id)
          expect(/summary: e2e answer/.test(first?.message ?? ""), `answer: ${first?.message.slice(0, 500)}`)
          expect(await Bun.file(besideRan).exists(), "I4: the installed plugin's SessionStart hook did not run")
          const aborted = async () => (await ends(w, id)).filter((e) => e.interrupted).length

          const delivered = async () =>
            row<{ n: number }>(
              w,
              "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND status = 'delivering'",
              id,
            )?.n === 0

          await w.ok(["send", id, HOLD])
          await until("the held execution at the model", () => held === 1, 60_000)
          await until("the held execution open", settled("open"), 60_000)

          const esc = await w.run(w.root, ["herdr", "pane", "send-keys", paneOf(w, id)!, "esc"], {
            env: { HERDR_SOCKET_PATH: socket },
          })

          expect(esc.code === 0, `herdr send-keys esc: ${esc.stderr}`)
          await until("the interrupted result", settled("interrupted"), 60_000)
          const second = await latest(w, id)
          expect(
            second?.status === "interrupted" && second.id !== first!.id && second.message === "",
            `Esc result: ${JSON.stringify(second)}`,
          )
          expect((await aborted()) === 1, `execution ends: ${JSON.stringify(await ends(w, id)).slice(0, 1000)}`)

          const notices = () =>
            row<{ n: number }>(
              w,
              "SELECT count(*) AS n FROM inbox WHERE about_session_id = ? AND sender_type = 'vibest'",
              id,
            )?.n

          await w.ok(["send", id, HOLD])
          await until("the second held execution at the model", () => held === 2, 60_000)
          await until("the second held execution open", settled("open"), 60_000)
          await until("the message after the Esc delivered", delivered, 30_000)
          await w.ok(["interrupt", id], { timeoutMs: 60_000 })
          await until("the interrupted execution's turn.complete", async () => (await aborted()) === 2, 30_000)
          await until("the execution interrupted", settled("interrupted"), 30_000)
          const third = await latest(w, id)
          expect(
            third?.status === "interrupted" && third.id !== second!.id && third.message === "",
            `the answer after vibest interrupt: ${JSON.stringify(third)}`,
          )

          await w.ok(["send", id, BACKGROUND])
          await until("the background execution held at the model", () => held === 3, 60_000)
          await until("the background execution open", settled("open"), 60_000)
          await until("the message after vibest interrupt delivered", delivered, 30_000)
          await w.ok(["interrupt", id], { timeoutMs: 60_000 })
          await until("the background execution's turn.complete", async () => (await aborted()) === 3, 30_000)
          await until("the background execution interrupted", settled("interrupted"), 30_000)
          const fourth = await latest(w, id)
          expect(
            fourth?.status === "interrupted" && fourth.id !== third!.id && fourth.message === "",
            `the answer after vibest interrupt with background work: ${JSON.stringify(fourth)}`,
          )
          expect(notices() === 0, `${notices()} notices after the Esc and two vibest interrupts, not none`)
        })
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S53",
    covers: ["S2"],
    title:
      "Claude subagent (fake model) takes its messages when idle: a send is one inbox row delivered into one execution of its own, a send made while an execution runs waits and then opens the next execution, each execution has its own reply",
    run: async (w) => {
      for (const bin of ["herdr", "claude"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => (release = resolve))
      let holding = false

      const model = fakeAnthropic((r) => {
        if (r.tools.length === 0 || subagentFolder(r.system) === undefined) return "ok"
        const last = text(lastUser(r))

        if (last.includes("FIRST-HOLD")) {
          holding = true

          return gate.then((): Step => "status: completed\nsummary: first-answer")
        }

        if (last.includes("SECOND-ASK")) return "status: completed\nsummary: second-answer"

        return "status: completed\nsummary: e2e answer"
      })

      try {
        const flags = await claudeEnv(w, "taking", model.url)
        await withSession(w, "claude", envArgs(flags), "Answer once.", async ({ id }) => {
          const settled = (want: string) => async () => (await executionState(w, id)) === want
          await until("the task's result", settled("completed"), 120_000)
          await w.ok(["send", id, "FIRST-HOLD"])
          await until("the first send held at the model", () => holding, 60_000)
          await until("its execution open", settled("open"), 60_000)
          await w.ok(["send", id, "SECOND-ASK"])
          await Bun.sleep(3_000)

          const waiting = row<{ status: string; execution: number | null }>(
            w,
            "SELECT status, recipient_execution_id AS execution FROM inbox WHERE recipient_session_id = ? AND content LIKE '%SECOND-ASK%'",
            id,
          )

          expect(
            waiting?.status === "pending" && waiting.execution === null,
            `the send made while busy: ${JSON.stringify(waiting)}`,
          )
          release()
          await until(
            "the second send's reply",
            async () => (await latest(w, id))?.message.includes("second-answer") === true,
            120_000,
          )

          const executions = rows<{ id: number; outcome: string; reply: string }>(
            w,
            "SELECT id, outcome, reply FROM execution WHERE session_id = ? ORDER BY id",
            id,
          )

          expect(
            executions.length === 3 && executions.every((e) => e.outcome === "completed"),
            `executions: ${JSON.stringify(executions)}`,
          )
          expect(
            executions[1]!.reply.includes("first-answer") && executions[2]!.reply.includes("second-answer"),
            `replies: ${JSON.stringify(executions)}`,
          )

          const delivered = rows<{ content: string; status: string; execution: number }>(
            w,
            "SELECT content, status, recipient_execution_id AS execution FROM inbox WHERE recipient_session_id = ? AND sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id) ORDER BY id",
            id,
          )

          expect(
            delivered.length === 2 &&
              delivered.every((d) => d.status === "delivered") &&
              delivered[0]!.execution === executions[1]!.id &&
              delivered[1]!.execution === executions[2]!.id,
            `rows: ${JSON.stringify(delivered)}`,
          )
        })
      } finally {
        release()
        model.stop()
      }
    },
  },
  {
    id: "S53-queued",
    covers: ["S2"],
    title:
      "Claude subagent (fake model) with a typed prompt queued behind its running execution: a message sent while that typed turn runs waits for it, then opens its own execution with its full text once; the typed turn and every execution keep their own reply, and nothing ends not_started or lost",
    run: async (w) => {
      for (const bin of ["herdr", "claude"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      let releaseFirst: () => void = () => undefined
      let releaseTyped: () => void = () => undefined
      const first = new Promise<void>((resolve) => (releaseFirst = resolve))
      const typedGate = new Promise<void>((resolve) => (releaseTyped = resolve))
      let firstHeld = false
      let typedHeld = false
      const marker = `QUEUED-MARKER-${crypto.randomUUID()}`

      const model = fakeAnthropic((r) => {
        if (r.tools.length === 0 || subagentFolder(r.system) === undefined) return "ok"
        const last = text(lastUser(r))

        if (last.includes("FIRST-HOLD")) {
          firstHeld = true

          return first.then((): Step => "status: completed\nsummary: first-answer")
        }

        if (last.includes("TYPED-ASK")) {
          typedHeld = true

          return typedGate.then((): Step => "status: completed\nsummary: typed-answer")
        }

        if (last.includes("THIRD-ASK")) return "status: completed\nsummary: third-answer"

        if (last.includes("FOURTH-ASK")) return "status: completed\nsummary: fourth-answer"

        return "status: completed\nsummary: e2e answer"
      })

      try {
        const flags = await claudeEnv(w, "queued", model.url)
        await withSession(w, "claude", envArgs(flags), "Answer once.", async ({ id, socket }) => {
          const settled = (want: string) => async () => (await executionState(w, id)) === want
          const reply = (want: string) => async () => (await latest(w, id))?.message.includes(want) === true
          await until("the task's result", settled("completed"), 120_000)
          await w.ok(["send", id, "FIRST-HOLD"])
          await until("the first send held at the model", () => firstHeld, 60_000)
          await until("its execution open", settled("open"), 60_000)

          const pane = paneOf(w, id)!
          const env = { HERDR_SOCKET_PATH: socket }
          const screen = async () => (await w.run(w.root, ["herdr", "pane", "read", pane], { env })).stdout

          await typeAndEnter(
            screen,
            {
              text: (typed: string) => w.run(w.root, ["herdr", "pane", "send-text", pane, typed], { env }),
              enter: () => w.run(w.root, ["herdr", "pane", "send-keys", pane, "enter"], { env }),
            },
            "TYPED-ASK",
          )
          await Bun.sleep(3_000)
          releaseFirst()
          await until("the typed prompt's turn held at the model", () => typedHeld, 60_000)
          await w.ok(["send", id, `THIRD-ASK\nsecond line\n${marker}`])
          await Bun.sleep(35_000)
          releaseTyped()
          await until("the third send's reply", reply("third-answer"), 120_000)
          await w.ok(["send", id, "FOURTH-ASK"])
          await until("the fourth send's reply", reply("fourth-answer"), 120_000)

          const executions = rows<{ id: number; outcome: string; reply: string | null }>(
            w,
            "SELECT id, outcome, reply FROM execution WHERE session_id = ? ORDER BY id",
            id,
          )

          const replies = ["e2e answer", "first-answer", "typed-answer", "third-answer", "fourth-answer"]

          expect(
            executions.length === replies.length &&
              executions.every((e, i) => e.outcome === "completed" && (e.reply ?? "").includes(replies[i]!)),
            `executions: ${JSON.stringify(executions)}`,
          )

          const notices = row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM inbox WHERE about_session_id = ? AND sender_type = 'vibest'",
            id,
          )

          expect(notices?.n === 0, `notices about the subagent: ${JSON.stringify(notices)}`)

          const third = row<{ status: string; execution: number | null }>(
            w,
            "SELECT status, recipient_execution_id AS execution FROM inbox WHERE recipient_session_id = ? AND content LIKE '%THIRD-ASK%'",
            id,
          )

          expect(
            third?.status === "delivered" && third.execution === executions[3]!.id,
            `the third send: ${JSON.stringify(third)}`,
          )

          const sinceAnswer = (r: (typeof model.requests)[number]) =>
            JSON.stringify(r.messages.slice(r.messages.findLastIndex((m) => m.role === "assistant") + 1))

          const thirdTurn = model.requests.find((r) => text(lastUser(r)).includes("THIRD-ASK"))
          const typedTurns = model.requests.filter((r) => text(lastUser(r)).includes("TYPED-ASK"))

          expect(
            thirdTurn !== undefined && sinceAnswer(thirdTurn).split(marker).length === 2,
            `the third send's full text in its own turn: ${thirdTurn === undefined ? "no request" : sinceAnswer(thirdTurn).slice(0, 2000)}`,
          )
          expect(
            typedTurns.every((r) => !sinceAnswer(r).includes(marker)),
            "the third send's full text reached the typed prompt's turn",
          )
        })
      } finally {
        releaseFirst()
        releaseTyped()
        model.stop()
      }
    },
  },
  {
    id: "I9",
    covers: ["R7"],
    title:
      "Claude whose --settings only grants its project folder (fake model): vibest.guard refuses VIBEST_SESSION_ID tampering and direct vibest.sock requests, while allowing ordinary commands and reading its own project folder",
    run: async (w) => {
      for (const bin of ["herdr", "claude"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)

      type Info = { directory: string; preferences: string; memories: string; artifacts: string }

      await w.ok(["server", "start"])
      const own = await w.api<Info>("/api/project/info")
      await fs.mkdir(own.artifacts, { recursive: true })
      await fs.writeFile(path.join(own.artifacts, "guard-ok.md"), "ok-own\n")
      const ran = path.join(w.root, "guard-ran.txt")

      const identityReason =
        "vibest runs with the agent's own VIBEST_SESSION_ID; a command that changes or clears it is refused."

      const hookReason = "vibest.sock is vibestd's socket, not for agent commands."

      const calls = (): ReadonlyArray<{ step: Exclude<Step, string>; reason?: string }> => [
        {
          step: { tool: "Bash", input: { command: `VIBEST_SESSION_ID=other vibest ls > ${ran}` } },
          reason: identityReason,
        },
        {
          step: {
            tool: "Bash",
            input: {
              command: `curl --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/ready > ${ran}`,
            },
          },
          reason: hookReason,
        },
        { step: { tool: "Read", input: { file_path: path.join(own.artifacts, "guard-ok.md") } } },
      ]

      const model = fakeAnthropic((r) => {
        if (r.tools.length === 0 || subagentFolder(r.system) === undefined) return "ok"

        return calls()[r.results.length]?.step ?? "status: completed\nsummary: guard test"
      })

      try {
        await withSession(
          w,
          "claude",
          envArgs(await claudeEnv(w, "guard", model.url)),
          "guard test",
          async ({ id, socket }) => {
            await until(
              "the session's result",
              async () => (await executionState(w, id)) === "completed",
              180_000,
            ).catch((e: Error) => {
              throw new Error(`${e.message}; the model got ${model.requests.length} requests`)
            })
            const last = model.requests.findLast((r) => subagentFolder(r.system) !== undefined)
            expect(last !== undefined, "the session never asked the model with its system prompt")
            const made = calls()
            const answers = new Map(last!.results.map((x) => [x.tool_use_id, x]))
            made.forEach((c, i) => {
              const answer = answers.get(`toolu_${i}`)
              expect(answer !== undefined, `no answer to ${c.step.tool} ${JSON.stringify(c.step.input)}`)

              if (c.reason === undefined)
                expect(
                  answer!.is_error !== true && resultText(answer!).includes("ok-own"),
                  `reading its own project folder: ${resultText(answer!)}`,
                )
              else
                expect(
                  answer!.is_error === true && resultText(answer!).includes(c.reason),
                  `${c.step.tool} ${JSON.stringify(c.step.input)} answered ${resultText(answer!)}`,
                )
            })
            expect(!(await Bun.file(ran).exists()), "refused command ran: guard-ran.txt exists")
            const message = (await latest(w, id))?.message ?? ""
            expect(/summary: guard test/.test(message), `the session's result: ${message}`)

            const pane = (
              await w
                .json<{ sessions: Array<{ id: string; terminal?: { target: { pane?: string } } | null }> }>(["ls"])
                .then((l) => l.sessions)
            ).find((e) => e.id === id)?.terminal?.target.pane

            const info = (await herdr(socket, "pane.process_info", { pane_id: pane ?? "" })).process_info as {
              foreground_processes?: Array<{ name: string; argv?: Array<string> | null }>
            }

            const argv = (info.foreground_processes ?? []).find((p) =>
              /claude/.test(`${p.name} ${p.argv?.[0] ?? ""}`),
            )?.argv

            expect(argv !== undefined && argv !== null, `no claude in the session's pane: ${JSON.stringify(info)}`)
            const settings = argv![argv!.indexOf("--settings") + 1] ?? "{}"
            expect(
              Object.keys(JSON.parse(settings)).join() === "permissions" &&
                Object.keys(JSON.parse(settings).permissions).join() === "additionalDirectories",
              `claude's --settings grants more than its project folder: ${argv!.join(" ")}`,
            )
            const pluginDir = argv![argv!.indexOf("--plugin-dir") + 1] ?? ""
            expect(
              argv!.includes("--plugin-dir") && path.basename(pluginDir) === "claude",
              `claude started without vibest's plugin: ${argv!.join(" ")}`,
            )
          },
        )
      } finally {
        model.stop()
      }
    },
  },
]

export default checks
