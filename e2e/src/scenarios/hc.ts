import fs from "node:fs/promises"
import path from "node:path"

import type { Schema } from "effect"

import type { Check } from "../check.ts"
import {
  ask,
  creatorIn,
  delegatingModel,
  entryRun,
  type Message,
  piDir,
  reply,
  sseHeaders,
  text,
  toolCall,
} from "../fake-model.ts"
import {
  binary,
  entryIdInLs,
  entryInLs,
  expect,
  needs,
  parseTerminalJson,
  row,
  rows,
  runId,
  runtimeOf,
  SESSIONS,
  until,
  vibestd,
  vibestdWatch,
  type World,
} from "../world.ts"
import { project } from "./inbox.ts"

type Entry = { sessionId: string; agent: string; execution: { outcome: string | null } | null }

type Sample = { at: number; end: number; status: string; outcome: string | null | undefined }

type Watched = {
  type: string
  projects: Array<{ projectId: string; status: string }>
  sessions: Array<Entry & { projectId: string }>
  statuses: Array<{ sessionId: string; status: string; finishedTurns: number | null }>
}

type HcListed = { address: string; name?: string | null; state: string }

type HcTerminal = {
  address: string
  name?: string | null
  parent?: string | null
  notify?: boolean
  state: string
  labels: Record<string, string>
  foreground?: { name: string; argv: Array<string> } | null
}

export const isolatedCore = async (
  w: World,
  piAgentDir: string,
  tag: string,
  terminalEnv: Record<string, string> = {},
) => {
  const dirs = {
    state: path.join(w.root, `${tag}-state`),
    config: path.join(w.root, `${tag}-config`),
    runtime: path.join(w.root, `${tag}-runtime`),
  }

  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true })

  const env = {
    HC_SESSION: tag,
    XDG_RUNTIME_DIR: dirs.runtime,
    XDG_STATE_HOME: dirs.state,
    XDG_CONFIG_HOME: dirs.config,
    PI_CODING_AGENT_DIR: piAgentDir,
    CLAUDE_CONFIG_DIR: undefined,
    ...terminalEnv,
  }

  const hc = (...args: Array<string>) => w.run(w.root, ["hc", ...args], { env })
  const started = await hc("server", "start")
  expect(started.code === 0, `hc server start: ${started.stderr}${started.stdout}`)

  return {
    env,
    terminals: async () => {
      const listed = await hc("ls", "--all", "--json")
      expect(listed.code === 0, `hc ls: ${listed.stderr}`)

      return (JSON.parse(listed.stdout) as { terminals: Array<HcListed> }).terminals
    },
    hc,
    get: async (terminal: string) => JSON.parse((await hc("get", terminal, "--json")).stdout) as HcTerminal,
    screens: async () => {
      const listed = JSON.parse((await hc("ls", "--all", "--json")).stdout) as { terminals: Array<HcListed> }
      const shown: Array<string> = []

      for (const t of listed.terminals)
        shown.push(`--- ${t.address} ${t.name ?? ""} ${t.state}\n${(await hc("read", t.address)).stdout.trim()}`)

      return shown.join("\n")
    },
    stop: () => hc("server", "stop"),
  }
}

export const addressOf = (id: string) => {
  const parsed = parseTerminalJson(id)

  if (parsed !== undefined) return parsed.address ?? ""

  return id.split("@")[0] ?? ""
}

const onHcSocket = (id: string | undefined, address: string, socket: string) =>
  id === address || id === `${address}@${socket}`

const configureRuntime = async (w: World, runtime: string | undefined) => {
  const file = path.join(w.vibestHome, "vibest.json")
  const before = await fs.readFile(file, "utf8").catch(() => undefined)
  const config = before === undefined ? {} : (JSON.parse(before) as Schema.JsonObject)
  await fs.writeFile(file, JSON.stringify({ ...config, runtime }))

  return () => (before === undefined ? fs.rm(file, { force: true }) : fs.writeFile(file, before))
}

const checks: ReadonlyArray<Check> = [
  {
    id: "S33",
    title:
      "herdr-core runtime: a Pi entry session started with --runtime hc runs `vibest run`, the subagent starts in hc as its child (no notes, outlives it), results and a send go both ways; the entry session terminal carries vibest.project=<project> and vibest.session=<entry session id>, with no herdr.space/tab labels, and readable project and task names",
    run: async (w) => {
      needs("pi", "hc")
      const model = delegatingModel("pi", { heldMs: 3_000 })
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-hc", model.url)
      const env = `PI_CODING_AGENT_DIR=${piAgentDir}`
      const core = await isolatedCore(w, piAgentDir, "hc")

      try {
        const repo = await project(w, "hc")
        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: piAgentDir },
          processEnv: { CLAUDE_CONFIG_DIR: undefined },
          extra: ["--runtime", "hc"],
          name: "hc-main",
          hc: { run: core.hc },
          timeoutMs: 60_000,
        })
        const entryId = await entryIdInLs(w, repo, 60_000)

        const reached = (what: string, marker: string) =>
          until(
            what,
            () =>
              model.seen.some(
                (m) =>
                  m.includes("<vibest-agent-message>") &&
                  !m.includes(`<session-id>${entryId}</session-id>`) &&
                  m.includes(marker),
              ),
            180_000,
          ).catch(async (e: Error) => {
            throw new Error(
              `${e.message}; the model saw: ${JSON.stringify(model.seen, null, 1)}\nterminals:\n${await core.screens()}`,
            )
          })

        const samples = new Map<string, Array<Sample>>()
        let sampling = true

        const sampler = (async () => {
          while (sampling) {
            const at = Date.now()

            const watched = (await vibestdWatch(w, repo).catch(() => undefined)) as Watched | undefined
            const end = Date.now()

            for (const e of watched?.statuses ?? [])
              samples.set(e.sessionId, [
                ...(samples.get(e.sessionId) ?? []),
                {
                  at,
                  end,
                  status: e.status,
                  outcome: watched!.sessions.find((s) => s.sessionId === e.sessionId)?.execution?.outcome,
                },
              ])
            await Bun.sleep(100)
          }
        })()

        await w.okViaEntry(["run", "pi", "--runtime", "hc", "--env", env, "--title", "Fix login bug", ask("zero")], {
          cwd: repo,
          timeoutMs: 60_000,
        })
        await reached("the entry session's execution on the first result", "done-zero")
        await reached("the entry session's execution on the result of the subagent it started", "done-one")
        await reached("the entry session's execution on the result after its vibest send", "done-two")
        await until(
          "the entry session idle after its last execution",
          () => samples.get(entryId)?.at(-1)?.status === "idle",
          60_000,
        )
        sampling = false
        await sampler

        const projectId = row<{ p: string }>(w, `SELECT project_id AS p FROM ${SESSIONS} s WHERE id = ?`, entryId)?.p
        const entryAt = runtimeOf(w, entryId)
        expect(entryAt.kind === "hc", `the entry session runs in ${JSON.stringify(entryAt)}, not hc`)
        const entryTerminal = await core.get(addressOf(entryAt.id!))
        expect(entryTerminal.name === "hc-main", `the entry session terminal name: ${entryTerminal.name}`)
        expect(
          onHcSocket(entryAt.id, entryTerminal.address, w.hcSocket),
          `the entry session identity changed: ${entryAt.id}`,
        )
        expect(
          entryTerminal.labels["herdr.space"] === undefined &&
            entryTerminal.labels["herdr.tab"] === undefined &&
            entryTerminal.labels["vibest.runtime"] === "hc" &&
            entryTerminal.labels["vibest.session"] === entryId &&
            entryTerminal.labels["vibest.project"] === projectId,
          `the entry session terminal's labels: ${JSON.stringify(entryTerminal.labels)} (project ${projectId}, entryId ${entryId})`,
        )
        const sub = model.sessionId()
        const subAt = runtimeOf(w, sub)
        expect(subAt.kind === "hc", `the subagent ${sub} runs in ${JSON.stringify(subAt)}, not hc`)
        const subTerminal = await core.get(addressOf(subAt.id!))

        const taskSlug = ask("one")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 27)
          .replace(/-+$/, "")

        expect(
          subTerminal.name === `${taskSlug}-${sub.slice(-4).toLowerCase()}`,
          `the task-derived terminal name: ${subTerminal.name}`,
        )
        expect(onHcSocket(subAt.id, subTerminal.address, w.hcSocket), `the subagent identity changed: ${subAt.id}`)
        expect(
          subTerminal.parent === entryTerminal.address &&
            subTerminal.notify === false &&
            subTerminal.labels["vibest.session"] === sub &&
            subTerminal.labels["vibest.project"] === projectId &&
            subTerminal.labels["herdr.space"] === undefined,
          `the subagent's terminal: ${JSON.stringify(subTerminal)}; entryId ${entryTerminal.address}`,
        )

        const shown = (id: string) =>
          JSON.stringify((samples.get(id) ?? []).map((x) => `${x.at % 100_000} ${x.status}/${x.outcome}`))

        const entrySeen = samples.get(entryId) ?? []
        const entryWorking = entrySeen.findIndex((x) => x.status === "working")
        expect(
          entryWorking >= 0 && entrySeen.slice(entryWorking).some((x) => x.status === "idle"),
          `the entry session was not seen working, then idle: ${shown(entryId)}`,
        )
        const subSeen = samples.get(sub) ?? []

        for (const marker of ["one", "two"]) {
          const execution = model.answered.find((t) => t.marker === marker)
          expect(execution !== undefined, `the model never answered the subagent's ${marker} task`)
          const during = subSeen.filter((x) => x.at > execution!.from + 500 && x.end < execution!.to)
          expect(
            during.length > 0 && during.every((x) => x.status === "working"),
            `the subagent was not shown working while the model held its ${marker} answer (${execution!.from % 100_000}-${execution!.to % 100_000}): ${shown(sub)}`,
          )
        }

        const listed = await core.terminals()
        const all = await Promise.all(listed.map((t) => core.get(t.address)))
        const titled = all.find((t) => t.parent === entryTerminal.address && t.address !== subTerminal.address)
        expect(
          titled !== undefined &&
            titled.name === `fix-login-bug-${titled.labels["vibest.session"]?.slice(-4).toLowerCase()}`,
          `the explicit-title terminal: ${JSON.stringify(titled)}`,
        )
        expect(
          all.every((t) => listed.find((entry) => entry.address === t.address)?.name === t.name),
          `hc ls and hc get names differ: ${JSON.stringify(listed)}`,
        )
        expect(
          all.every((t) => t.labels["vibest.runtime"] === "hc"),
          `terminals vibest did not label: ${JSON.stringify(all.filter((t) => t.labels["vibest.runtime"] !== "hc"))}`,
        )
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "S34",
    title:
      "herdr-core runtime: `vibest --runtime hc` typed into a terminal of the user's own core starts the entry session in place, in that terminal on that core, and labels it for herdr-app; when its harness exits, vibest closes that terminal",
    run: async (w) => {
      needs("pi", "hc")
      const model = delegatingModel("pi")
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-hc-here", model.url)
      const core = await isolatedCore(w, piAgentDir, "hc-here")

      try {
        const repo = await project(w, "hc-here")
        const opened = await core.hc("run", "--bg", "--keep", "--name", "users-own", "--json")
        expect(opened.code === 0, `hc run: ${opened.stderr}${opened.stdout}`)
        const users = await core.get("users-own")
        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: piAgentDir },
          extra: ["--runtime", "hc"],
          hc: { run: core.hc, terminal: "users-own" },
          timeoutMs: 90_000,
        })

        const entryId = await entryIdInLs(w, repo, 90_000).catch(async (e: Error) => {
          throw new Error(`${e.message}\nterminals:\n${await core.screens()}`)
        })

        const at = runtimeOf(w, entryId)

        expect(
          at.kind === "hc" && onHcSocket(at.id, users.address, w.hcSocket),
          `the entry session runs in ${JSON.stringify(at)}, not in ${users.address} on ${w.hcSocket}`,
        )
        const projectId = row<{ p: string }>(w, `SELECT project_id AS p FROM ${SESSIONS} s WHERE id = ?`, entryId)?.p
        await until(
          "vibest labels on the user's terminal",
          async () => {
            const { name, labels } = await core.get("users-own")

            return (
              name === "users-own" &&
              labels["vibest.runtime"] === "hc" &&
              labels["vibest.project"] === projectId &&
              labels["vibest.session"] === entryId &&
              labels["herdr.space"] === undefined &&
              labels["herdr.tab"] === undefined
            )
          },
          30_000,
        )
        const all = await core.terminals()
        expect(all.length === 1, `vibest opened terminals of its own: ${JSON.stringify(all)}`)

        const harness = () =>
          row<{ pid: number | null; ended: number | null }>(
            w,
            "SELECT pid, ended_at AS ended FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1",
            entryId,
          )

        await until("the entry session's harness pid recorded", () => (harness()?.pid ?? null) !== null, 30_000)
        process.kill(harness()!.pid!, "SIGTERM")
        await until("the entry session's exit recorded", () => (harness()?.ended ?? null) !== null, 60_000)
        await until(
          "the user's terminal closed with the entry session's harness",
          async () => !(await core.terminals()).some((t) => t.address === users.address && t.state === "live"),
          30_000,
        )
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "S35",
    title:
      "herdr-core runtime: vibest typed into an isolated hc terminal with no --runtime starts the entry session there; the subagent it starts inherits hc; vibest run --runtime herdr places a subagent in this run's herdr",
    run: async (w) => {
      needs("pi", "hc", "herdr")
      const model = delegatingModel("pi")
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-follow", model.url)
      const env = `PI_CODING_AGENT_DIR=${piAgentDir}`
      const core = await isolatedCore(w, piAgentDir, "follow")

      try {
        const repo = await project(w, "follow")
        const opened = await core.hc("run", "--bg", "--keep", "--name", "caller", "--json")
        expect(opened.code === 0, `hc run: ${opened.stderr}${opened.stdout}`)
        const caller = await core.get("caller")
        const which = path.join(w.root, "which-vibest")
        const looked = await core.hc("send", "caller", `command -v vibest > '${which}'`)
        expect(looked.code === 0, `hc send command -v: ${looked.stderr}`)
        await until(
          "command -v vibest is this build",
          async () => (await fs.readFile(which, "utf8").catch(() => "")).trim() === binary,
          30_000,
        ).catch(async (e: Error) => {
          throw new Error(
            `${e.message}; command -v vibest wrote ${JSON.stringify(await fs.readFile(which, "utf8").catch(() => ""))}; screen:\n${await core.screens()}`,
          )
        })
        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: piAgentDir },
          hc: { run: core.hc, terminal: "caller" },
          timeoutMs: 90_000,
        })

        const entryId = await entryIdInLs(w, repo, 90_000).catch(async (e: Error) => {
          throw new Error(`${e.message}\nterminals:\n${await core.screens()}`)
        })

        const entryAt = runtimeOf(w, entryId)
        expect(
          entryAt.kind === "hc" && onHcSocket(entryAt.id, caller.address, w.hcSocket),
          `the entry session runs in ${JSON.stringify(entryAt)}, not in ${caller.address} on ${w.hcSocket}`,
        )
        await w.okViaEntry(["run", "pi", "--runtime", "hc", "--env", env, "--title", "Wake parent", ask("zero")], {
          cwd: repo,
          timeoutMs: 60_000,
        })
        await until("the entry session starts a subagent", () => model.sessionId() !== "", 180_000).catch(
          async (e: Error) => {
            throw new Error(
              `${e.message}; the model saw: ${JSON.stringify(model.seen, null, 1)}\nterminals:\n${await core.screens()}`,
            )
          },
        )
        const sub = model.sessionId()
        await until(
          "the inherited subagent's terminal",
          () => {
            const at = runtimeOf(w, sub)

            return at.kind === "hc" && at.id !== undefined && at.id !== ""
          },
          60_000,
        )
        const subAt = runtimeOf(w, sub)
        const subTerminal = await core.get(addressOf(subAt.id!))
        expect(
          subAt.kind === "hc" && onHcSocket(subAt.id, subTerminal.address, w.hcSocket),
          `the subagent runs in ${JSON.stringify(subAt)}`,
        )
        expect(
          subTerminal.parent === caller.address,
          `the subagent's parent is ${subTerminal.parent}, not ${caller.address}`,
        )

        const placed = JSON.parse(
          await w.okViaEntry(
            ["run", "pi", "--runtime", "herdr", "--env", env, "--title", "Place in herdr", ask("side")],
            {
              cwd: repo,
              timeoutMs: 90_000,
            },
          ),
        ) as { sessionId: string }

        await until(
          "the herdr subagent's terminal",
          () => runtimeOf(w, placed.sessionId).id?.startsWith(`${w.herdrSession}/`) === true,
          60_000,
        ).catch(async (e: Error) => {
          throw new Error(`${e.message}; runtime ${JSON.stringify(runtimeOf(w, placed.sessionId))}`)
        })
        const herdrAt = runtimeOf(w, placed.sessionId)
        expect(herdrAt.kind === "herdr", `the herdr subagent runs in ${JSON.stringify(herdrAt)}`)
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "S36",
    title:
      "herdr-core runtime: a subagent execution that ended unwatched is done in Watch, for it and its project; Session.Seen raises herdr.seen to that execution and it is idle",
    run: async (w) => {
      needs("pi", "hc")
      const model = delegatingModel("pi")
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-hc-seen", model.url)
      const env = `PI_CODING_AGENT_DIR=${piAgentDir}`
      const core = await isolatedCore(w, piAgentDir, "hc-seen")
      const restore = await configureRuntime(w, "hc")

      try {
        const repo = await project(w, "hc-seen")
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
        await entryInLs<Entry>(w, repo, 60_000)

        const sub = await runId(
          w,
          ["pi", "--runtime", "hc", "--env", env, "--title", "Check seen state", "--", ask("seen")],
          {
            cwd: repo,
            timeoutMs: 60_000,
          },
        )

        let last: Watched | undefined

        const snapshot = async () => {
          const first = (await vibestdWatch(w, repo)) as Watched | undefined
          expect(first?.type === "snapshot", `Watch did not answer a Snapshot: ${JSON.stringify(first).slice(0, 400)}`)
          last = first

          return first!
        }

        const subOf = (watched: Watched) => {
          const status = watched.statuses.find((s) => s.sessionId === sub)
          const session = watched.sessions.find((s) => s.sessionId === sub)

          return status === undefined || session === undefined ? undefined : { ...status, projectId: session.projectId }
        }

        await until(
          "the subagent done in Watch after its execution",
          async () => {
            const s = subOf(await snapshot())

            return s?.status === "done" && (s.finishedTurns ?? 0) >= 1
          },
          180_000,
        ).catch(async (e: Error) => {
          throw new Error(`${e.message}; last Watch: ${JSON.stringify(last)}\nterminals:\n${await core.screens()}`)
        })
        const { finishedTurns: finished, projectId } = subOf(last!)!
        expect(
          last!.projects.find((p) => p.projectId === projectId)?.status === "done",
          `the project is not done: ${JSON.stringify(last!.projects)}`,
        )
        const marked = await vibestd(w, repo, "POST", `/api/session/${sub}/seen`, { finishedTurns: finished })
        expect(marked.error === undefined, `Session.Seen: ${JSON.stringify(marked)}`)
        await until(
          "the subagent idle after Session.Seen",
          async () => subOf(await snapshot())?.status === "idle",
          30_000,
        ).catch((e: Error) => {
          throw new Error(`${e.message}; last Watch: ${JSON.stringify(last)}`)
        })

        const at = runtimeOf(w, sub)

        const labels = (await core.get(addressOf(at.id!))).labels
        expect(labels["herdr.seen"] === String(finished), `herdr.seen ${labels["herdr.seen"]}, finished ${finished}`)
      } finally {
        model.stop()
        await w.stopServer()
        await restore()
        await core.stop()
      }
    },
  },
  {
    id: "S59",
    title:
      "herdr-core runtime: a subagent's harness starts after the user's shell rc, with the vibest that started it still first on PATH when the rc puts another vibest first; when it exits before it started working, the creator is told at once with the terminal's last lines and vibest closes that terminal",
    run: async (w) => {
      needs("pi", "hc")
      const model = delegatingModel("pi")
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-hc-exit", model.url)
      const core = await isolatedCore(w, piAgentDir, "hc-exit")
      const broken = await piDir(w, "pi-hc-exit-broken", model.url)
      await fs.rm(path.join(broken, "sessions"), { recursive: true, force: true })
      await fs.writeFile(path.join(broken, "sessions"), "")
      const zdotdir = path.join(w.root, "hc-exit-zdotdir")
      await fs.mkdir(zdotdir, { recursive: true })
      const other = path.join(w.root, "hc-exit-other-vibest")
      const ran = path.join(w.root, "hc-exit-other-vibest-ran")
      await fs.mkdir(other, { recursive: true })
      await fs.writeFile(path.join(other, "vibest"), `#!/bin/sh\necho "$@" >> '${ran}'\nexit 1\n`, { mode: 0o755 })
      const rcRan = path.join(w.root, "hc-exit-rc-ran")
      await fs.writeFile(path.join(zdotdir, ".zshrc"), `echo rc >> '${rcRan}'\nPATH='${other}':$PATH\n`)
      const zsh = (Bun.env.SHELL ?? "").endsWith("/zsh")

      try {
        const repo = await project(w, "hc-exit")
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
        await entryInLs<Entry>(w, repo, 60_000)

        const pinned = await runId(
          w,
          [
            "pi",
            "--runtime",
            "hc",
            "--env",
            `PI_CODING_AGENT_DIR=${piAgentDir}`,
            "--env",
            `ZDOTDIR=${zdotdir}`,
            "--title",
            "Pinned",
            "--",
            ask("pinned"),
          ],
          { cwd: repo, timeoutMs: 60_000 },
        )

        await until(
          "the subagent's plain vibest send reached its creator",
          () => model.seen.some((m) => m.includes(pinned) && m.includes("done-pinned")),
          120_000,
        ).catch(async (e: Error) => {
          throw new Error(
            `${e.message}; the model saw: ${JSON.stringify(model.seen, null, 1)}\nterminals:\n${await core.screens()}`,
          )
        })
        expect(
          !(await fs.exists(ran)),
          `the vibest the rc put first ran: ${await fs.readFile(ran, "utf8").catch(() => "")}`,
        )

        if (zsh) expect(await fs.exists(rcRan), "the rc did not run before the pinned subagent's harness")

        const sub = await runId(
          w,
          [
            "pi",
            "--runtime",
            "hc",
            "--env",
            `PI_CODING_AGENT_DIR=${broken}`,
            "--env",
            `ZDOTDIR=${zdotdir}`,
            "--title",
            "Exit at once",
            "--",
            ask("never"),
          ],
          { cwd: repo, timeoutMs: 60_000 },
        )

        const started = Date.now()

        const told = () => model.seen.find((m) => m.includes(sub) && m.includes("exited before it started working"))

        await until(
          "the creator told that the subagent exited before it started working",
          () => told() !== undefined,
          30_000,
        ).catch(async (e: Error) => {
          throw new Error(
            `${e.message}; the model saw: ${JSON.stringify(model.seen, null, 1)}\nterminals:\n${await core.screens()}`,
          )
        })
        const notice = told()!
        expect(notice.includes("ENOTDIR"), `the notice does not carry the terminal's last lines: ${notice}`)
        expect(Date.now() - started < 30_000, "the notice came only after the ready timeout")

        const address = addressOf(runtimeOf(w, sub).id!)
        await until(
          `the subagent's terminal ${address} closed after its harness exited`,
          async () => !(await core.terminals()).some((t) => t.address === address && t.state === "live"),
          30_000,
        ).catch(async (e: Error) => {
          throw new Error(`${e.message}\nterminals:\n${await core.screens()}`)
        })
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "S81",
    title:
      "herdr-core runtime: a harness whose job runs a shell before it (a shell that is not the terminal's root) starts, runs and finishes a shell command, then answers another input on the same process, with no exit, restart or notice; when the harness really exits back to the root shell, the exit is recorded and its creator told",
    run: async (w) => {
      needs("pi", "hc")
      const realPi = Bun.which("pi")!
      const seen: Array<string> = []

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: async (req) => {
          const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
          const entryAnswer = entryRun(messages)

          if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
          const last = messages.at(-1)
          seen.push(`${last?.role}: ${text(last)}`)
          const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))

          if (creatorIn(system) === undefined) return new Response(reply("ok"), { headers: sseHeaders })
          const task = /done-(\w+)/.exec(text(messages.findLast((m) => m.role === "user")))?.[1]

          if (task === "inner" && last?.role === "user")
            return new Response(toolCall("call-inner", "bash", { command: "sh -c 'sleep 1; echo inner-shell-ran'" }), {
              headers: sseHeaders,
            })

          return new Response(reply(task === undefined ? "ok" : `done-${task}\nstatus: completed`), {
            headers: sseHeaders,
          })
        },
      })

      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-hc-inner", `http://127.0.0.1:${server.port}/v1`)
      const core = await isolatedCore(w, piAgentDir, "hc-inner")
      const zdotdir = path.join(w.root, "hc-inner-zdotdir")
      const shim = path.join(w.root, "hc-inner-bin")
      const ran = path.join(w.root, "hc-inner-shim-ran")
      await fs.mkdir(zdotdir, { recursive: true })
      await fs.mkdir(shim, { recursive: true })
      await fs.writeFile(
        path.join(shim, "pi"),
        [
          "#!/bin/sh",
          `echo ran >> '${ran}'`,
          "exec 3<&0",
          "q=",
          `for a in "$@"; do q="$q '$(printf '%s' "$a" | sed "s/'/'\\\\\\\\''/g")'"; done`,
          "exec sh -s <<EOF",
          "sleep 3",
          `exec '${realPi}' $q <&3 3<&-`,
          "EOF",
          "",
        ].join("\n"),
        { mode: 0o755 },
      )

      const processes = (id: string) =>
        rows<{ id: number; pid: number | null; ended: number | null }>(
          w,
          "SELECT id, pid, ended_at AS ended FROM process WHERE session_id = ? ORDER BY id",
          id,
        )

      const notices = (id: string) =>
        rows<{ c: string }>(w, "SELECT text AS c FROM inbox WHERE about_session_id = ? AND sender_type = 'vibest'", id)

      const reply_ = async (id: string, want: string) =>
        (await w.json<{ reply: { text: string | null } | null }>(["result", id])).reply?.text?.includes(want) === true

      const failing = async (what: string, e: Error) => {
        const log = await fs.readFile(`${w.vibestHome}/vibestd.log`, "utf8").catch(() => "")
        throw new Error(
          `${what}: ${e.message}\nthe model saw: ${JSON.stringify(seen, null, 1)}\nterminals:\n${await core.screens()}\nvibestd.log:\n${log.slice(-4000)}`,
        )
      }

      try {
        const repo = await project(w, "hc-inner")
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
        await entryInLs<Entry>(w, repo, 60_000)

        const sub = await runId(
          w,
          [
            "pi",
            "--runtime",
            "hc",
            "--env",
            `PI_CODING_AGENT_DIR=${piAgentDir}`,
            "--env",
            `PATH=${shim}:${Bun.env.PATH}`,
            "--env",
            `ZDOTDIR=${zdotdir}`,
            "--title",
            "Inner shell",
            "--",
            ask("inner"),
          ],
          { cwd: repo, timeoutMs: 60_000 },
        )

        await until(
          "the first execution's reply after its shell command",
          () => reply_(sub, "done-inner"),
          120_000,
        ).catch((e: Error) => failing("first", e))
        expect(await fs.exists(ran), "the harness did not start through the shell shim")
        expect(
          seen.some((m) => m.startsWith("tool: ") && m.includes("inner-shell-ran")),
          `the shell command did not run to its end: ${JSON.stringify(seen, null, 1)}`,
        )

        const first = processes(sub)
        expect(
          first.length === 1 && first[0]!.ended === null,
          `processes after the first execution: ${JSON.stringify(first)}`,
        )
        expect(notices(sub).length === 0, `notices after the first execution: ${JSON.stringify(notices(sub))}`)

        await w.okViaEntry(["send", sub, "--", ask("again")], { cwd: repo })
        await until("the second input answered", () => reply_(sub, "done-again"), 120_000).catch((e: Error) =>
          failing("second", e),
        )

        const second = processes(sub)
        expect(
          second.length === 1 && second[0]!.id === first[0]!.id && second[0]!.ended === null,
          `processes after the second input: ${JSON.stringify(second)}`,
        )
        expect(notices(sub).length === 0, `notices after the second input: ${JSON.stringify(notices(sub))}`)

        const pid = second[0]!.pid
        expect(pid !== null, `${sub} reported no harness pid`)
        const command = (await w.run(repo, ["ps", "-o", "command=", "-p", String(pid)])).stdout
        expect(command.includes("pi"), `pid ${pid} is not the harness: ${command}`)
        process.kill(pid!, "SIGTERM")
        await until(`${sub}'s real exit recorded`, () => processes(sub)[0]?.ended !== null, 60_000).catch((e: Error) =>
          failing("exit", e),
        )
        await until(
          "the creator told of the real exit",
          () => notices(sub).some((n) => n.c.includes("exited")),
          30_000,
        ).catch((e: Error) => failing("exit notice", e))
      } finally {
        server.stop(true)
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "S76",
    covers: ["S77", "S78", "S79"],
    title:
      "hc: neither flag opens a new worktree and a new terminal; --split is refused because hc has no split; --worktree alone uses that session's directory and a new terminal; both is refused the same way",
    run: async (w) => {
      needs("pi", "hc")
      const model = delegatingModel("pi")
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-place", model.url)
      const env = `PI_CODING_AGENT_DIR=${piAgentDir}`
      const core = await isolatedCore(w, piAgentDir, "place")

      try {
        const repo = await project(w, "place")
        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: piAgentDir },
          processEnv: { CLAUDE_CONFIG_DIR: undefined },
          extra: ["--runtime", "hc"],
          name: "place-main",
          hc: { run: core.hc },
          timeoutMs: 60_000,
        })
        await entryIdInLs(w, repo, 60_000)

        const directoryOf = (id: string) =>
          row<{ directory: string }>(w, "SELECT directory FROM session WHERE id = ?", id)?.directory

        const placed = async (id: string) => {
          await until(
            `session ${id} placed`,
            () => {
              const at = runtimeOf(w, id)

              return at.kind === "hc" && (at.id ?? "") !== "" && directoryOf(id) !== undefined
            },
            90_000,
          )

          return { at: runtimeOf(w, id), directory: directoryOf(id)! }
        }

        const run = async (task: string, ...flags: Array<string>) =>
          (
            JSON.parse(
              await w.okViaEntry(
                ["run", "pi", "--runtime", "hc", "--env", env, "--title", task, ...flags, "--", ask(task)],
                { cwd: repo, timeoutMs: 90_000 },
              ),
            ) as { sessionId: string }
          ).sessionId

        const first = await run("neither")
        const a = await placed(first)
        expect(a.directory !== repo && !a.directory.startsWith(`${repo}/`), `neither used ${a.directory}`)
        const firstAddress = addressOf(a.at.id!)
        expect(firstAddress !== "", "neither opened no terminal")

        const refused = async (...flags: Array<string>) => {
          const before = row<{ n: number }>(w, "SELECT count(*) AS n FROM session")?.n

          const out = await w.viaEntry(
            ["run", "pi", "--runtime", "hc", "--env", env, "--title", "refused", ...flags, "--", ask("refused")],
            { cwd: repo, timeoutMs: 30_000 },
          )

          const said = `${out.stderr}${out.stdout}`

          expect(out.code !== 0 && said.includes("hc has no split"), `split was not refused: ${said}`)

          expect(
            row<{ n: number }>(w, "SELECT count(*) AS n FROM session")?.n === before,
            "a refused split recorded a session",
          )
        }

        await refused("--split", first)

        const joined = await run("joined", "--worktree", first)
        const c = await placed(joined)
        expect(c.directory === a.directory, `--worktree used ${c.directory}, not ${a.directory}`)
        expect(addressOf(c.at.id!) !== firstAddress, "--worktree opened no new terminal")

        await refused("--worktree", first, "--split", first)
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
]

export default checks
