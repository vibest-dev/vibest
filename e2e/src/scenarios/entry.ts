import fs from "node:fs/promises"
import path from "node:path"

import type { Schema } from "effect"

import type { Check } from "../check.ts"
import { ask, heldModel, piDir } from "../fake-model.ts"
import {
  binary,
  entryInLs,
  needs,
  replyOf,
  expect,
  fail,
  herdr,
  paneOf,
  row,
  runId,
  SESSIONS,
  until,
  type World,
} from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { dropHerdrSession, project } from "./inbox.ts"

type EntryRow = { id: string; directory: string; conversation: string | null; runtime: string | null }

const socketOf = (w: World, session: string) => w.herdrSocket(session)

const screen = async (socket: string, pane: string) =>
  (
    (await herdr(socket, "pane.read", { pane_id: pane, source: "visible", strip_ansi: true })) as {
      read: { text: string }
    }
  ).read.text

const liveEntry = (w: World) =>
  row<EntryRow>(
    w,
    `SELECT s.id, s.directory, s.harness_session_id AS conversation, s.runtime FROM ${SESSIONS} s
     WHERE s.agent_type = 'coordinator' AND s.ended_at IS NULL ORDER BY s.created_at DESC LIMIT 1`,
  )

const processStarts = (w: World) =>
  row<{ n: number }>(
    w,
    "SELECT count(*) AS n FROM process p JOIN session s ON s.id = p.session_id WHERE s.agent = 'coordinator'",
  )?.n ?? 0

const latestProcess = (w: World) =>
  row<{ ready: number | null; conversation: string | null }>(
    w,
    `SELECT p.ready_at AS ready, p.harness_session_id AS conversation FROM process p JOIN session s ON s.id = p.session_id
     WHERE s.agent = 'coordinator' ORDER BY p.started_at DESC, p.id DESC LIMIT 1`,
  )

const piReady = async (w: World, what: string) => {
  await until(`${what}: pi ready`, () => latestProcess(w)?.ready != null && liveEntry(w) !== undefined, 60_000)

  return { pane: paneOf(w, liveEntry(w)!.id)! }
}

const completed = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'", id)?.n ??
  0

const typePrompt = async (socket: string, pane: string, text: string) => {
  await herdr(socket, "pane.send_text", { pane_id: pane, text })
  await herdr(socket, "pane.send_keys", { pane_id: pane, keys: ["enter"] })
}

const readyConversation = async (w: World, what: string) => {
  await until(
    `${what}: the process ready with its conversation`,
    () => {
      const p = latestProcess(w)

      return p?.ready != null && p.conversation !== null
    },
    30_000,
  )

  return latestProcess(w)!.conversation
}

const execution = async (w: World, socket: string, pane: string, prompt: string, answer: string) => {
  const before = completed(w, liveEntry(w)!.id)
  await typePrompt(socket, pane, prompt)
  await answered(w, socket, pane, answer, before)
}

const answered = async (w: World, socket: string, pane: string, answer: string, before: number) => {
  const id = liveEntry(w)!.id
  await until(`the answer ${answer} on screen`, async () => (await screen(socket, pane)).includes(answer), 60_000)
  await until("the root session's conversation", () => (liveEntry(w)?.conversation ?? null) !== null, 30_000)
  await until("the root session's execution completed", () => completed(w, id) > before, 60_000)
}

const exitEntry = async (w: World, socket: string, pane: string, id: string) => {
  await herdr(socket, "pane.close", { pane_id: pane })
  await until(
    "the root session's process.end",
    () => row<{ e: number | null }>(w, `SELECT exited_at AS e FROM ${SESSIONS} s WHERE id = ?`, id)?.e != null,
    30_000,
  )
}

const checks: ReadonlyArray<Check> = [
  {
    id: "S10-launch",
    covers: ["S90"],
    title:
      "`vibest -- <prompt>` from a plain terminal in a subdirectory opens a root session in this run's herdr session at the repository root (the parent workspace) that answers the prompt without any typing, and its system prompt, appended to Pi's own as --append-system-prompt text, reaches the model naming the session and the project folder, with no system-prompt.md in its launch dir",
    run: async (w) => {
      needs("pi", "herdr")
      const model = heldModel()
      model.release()

      try {
        const env = { PI_CODING_AGENT_DIR: await piDir(w, "pi-launch", model.url) }
        await w.freshServer({ env })
        const sub = path.join(w.repository, "src")
        await fs.mkdir(sub)
        const argv = ["--harness", "pi", "--detach", "--", ask("launch")]
        const out = await w.ok(argv, { cwd: sub, env, timeoutMs: 60_000 })
        expect(/^session \S+ is starting in /m.test(out), `vibest printed: ${out}`)
        const socket = socketOf(w, w.herdrSession)
        const { pane } = await piReady(w, "the launched root session")
        await until("the root session's row", () => liveEntry(w) !== undefined, 30_000)
        const entry = liveEntry(w)!
        expect(out.includes(`session ${entry.id} is starting in`), `vibest printed: ${out}`)
        const root = await fs.realpath(w.repository)
        expect(entry.directory === root, `root session directory ${entry.directory}, not ${root}`)
        const terminal = (JSON.parse(entry.runtime ?? "{}") as { id?: string }).id ?? ""
        expect(terminal.startsWith(`${w.herdrSession}/`), `root session terminal ${terminal}`)
        await answered(w, socket, pane, "done-launch", 0)
        const info = await w.api<{ directory: string }>("/api/project/current")
        const system = model.systemOf("launch") ?? ""
        expect(system.includes(`Session: ${entry.id}`), `the model's system prompt does not name ${entry.id}`)
        expect(system.includes(info.directory), `the model's system prompt does not name ${info.directory}`)
        const file = path.join(w.root, "tmp", `vibest-${process.getuid!()}`, entry.id, "system-prompt.md")
        expect(!(await Bun.file(file).exists()), `${file} was written`)
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S84",
    covers: ["S10"],
    title:
      "a Pi root session whose execution shows in `vibest ls` and `vibest result` and whose pane closed after it: bare `vibest` starts a new root session and conversation (another conversation reported, the earlier prompt not on screen, S10); `vibest --resume <id prefix>` reopens the first one (its new process reports that conversation, the earlier prompt on screen); `--continue` with `--resume`, an unknown id and an archived session are refused and start nothing",
    run: async (w) => {
      needs("pi", "herdr")
      const model = heldModel()
      model.release()
      const session = w.herdrSession
      const socket = socketOf(w, session)

      try {
        const env = { PI_CODING_AGENT_DIR: await piDir(w, "pi-resume", model.url) }
        await w.freshServer({ env })

        const start = async (extra: ReadonlyArray<string>, what: string) => {
          const before = processStarts(w)
          await w.startEntry({ harness: "pi", session, env, extra, timeoutMs: 60_000 })
          await until(`${what}: a new process`, () => processStarts(w) > before, 60_000)

          return piReady(w, what)
        }

        const first = await start([], "the first root session")
        const prompt = ask("first")
        await execution(w, socket, first.pane, prompt, "done-first")
        const one = liveEntry(w)!
        await until(
          "Pi saved the conversation",
          () => Bun.spawnSync(["find", `${env.PI_CODING_AGENT_DIR}/sessions`, "-name", "*.jsonl"]).stdout.length > 0,
          30_000,
        )

        const resultOf = await w.json<{ reply?: { text: string | null } | null }>(["result", one.id], {
          cwd: w.repository,
        })

        expect(
          resultOf.reply?.text?.includes("done-first") === true,
          `result of the root session: ${JSON.stringify(resultOf)}`,
        )

        const listing = await w.json<{
          data: Array<{ sessionId: string; execution: { outcome: string | null } | null }>
        }>(["ls"], {
          cwd: w.repository,
        })

        expect(
          listing.data.find((e) => e.sessionId === one.id)?.execution?.outcome === "completed",
          `vibest ls: ${JSON.stringify(listing.data.map((e) => [e.sessionId, e.execution]))}`,
        )
        await exitEntry(w, socket, first.pane, one.id)

        const fresh = await start([], "the second root session")
        const two = liveEntry(w)!
        expect(two.id !== one.id, `bare vibest reopened session ${one.id}`)
        const started = await readyConversation(w, "the second root session")
        expect(started !== one.conversation, `bare vibest resumed conversation ${started}`)
        const shown = await screen(socket, fresh.pane)

        if (shown.includes("done-first")) fail(`the second root session shows the old conversation:\n${shown}`)
        await exitEntry(w, socket, fresh.pane, two.id)

        await start(["--resume", one.id.slice(0, -4)], "the resumed root session")

        const resumedIn = row<{ id: string }>(
          w,
          "SELECT session_id AS id FROM process ORDER BY started_at DESC LIMIT 1",
        )

        expect(resumedIn?.id === one.id, `--resume opened ${resumedIn?.id}, not ${one.id}`)
        const resumed = await readyConversation(w, "the resumed root session")
        expect(resumed === one.conversation, `resumed conversation ${resumed}, not ${one.conversation}`)
        await until(
          "the earlier prompt on the resumed screen",
          async () => (await screen(socket, paneOf(w, one.id)!)).includes("done-first"),
          30_000,
        )

        await w.ok(["archive", two.id], { env })
        const before = processStarts(w)

        for (const [args, refusal] of [
          [["--continue", "--resume", one.id], /--resume cannot be used with --continue/],
          [["--resume", "ses_nope"], /no session ses_nope in this project/],
          [["--resume", two.id], /was archived/],
        ] as const) {
          const refused = await w.vibest(["--detach", ...args], { env, timeoutMs: 60_000 })
          expect(
            refused.code !== 0 && refusal.test(refused.stderr + refused.stdout),
            `vibest ${args.join(" ")}: ${refused.code} ${refused.stderr}${refused.stdout}`,
          )
        }

        expect(processStarts(w) === before, "a refused vibest started a process")
      } finally {
        model.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "H24",
    title:
      "a Pi root session reports its conversation at startup, and /new, /resume and /fork in its TUI each report the conversation they open before the next execution, which completes in it",
    run: async (w) => {
      needs("pi", "herdr")
      const model = heldModel()
      model.release()
      const session = w.herdrSession
      const socket = socketOf(w, session)

      try {
        const env = { PI_CODING_AGENT_DIR: await piDir(w, "pi-switch", model.url) }
        await w.freshServer({ env })
        await w.startEntry({ harness: "pi", session, env, extra: [], timeoutMs: 60_000 })
        const { pane } = await piReady(w, "the root session")
        const started = await readyConversation(w, "the root session")
        await execution(w, socket, pane, ask("first"), "done-first")
        const id = liveEntry(w)!.id
        expect(liveEntry(w)!.conversation === started, `the conversation moved off ${started} without a switch`)

        const reported = async (command: string, from: ReadonlyArray<string | null>) => {
          await until(
            `${command}: a new conversation reported`,
            () => !from.includes(liveEntry(w)?.conversation ?? null),
            30_000,
          )

          return liveEntry(w)!.conversation!
        }

        await typePrompt(socket, pane, "/new")
        const fresh = await reported("/new", [started])
        await execution(w, socket, pane, ask("second"), "done-second")
        expect(liveEntry(w)!.conversation === fresh, `the execution after /new ran in ${liveEntry(w)!.conversation}`)

        await typePrompt(socket, pane, "/resume")
        await until("the /resume picker", async () => (await screen(socket, pane)).includes("Resume Session"), 30_000)
        await herdr(socket, "pane.send_text", { pane_id: pane, text: '"done-first"' })
        await herdr(socket, "pane.send_keys", { pane_id: pane, keys: ["enter"] })
        await until(
          "/resume: the first conversation reported",
          () => liveEntry(w)?.conversation === started,
          30_000,
        ).catch(async (e) =>
          fail(
            `${e}\n${await screen(socket, pane)}\nconversation ${liveEntry(w)?.conversation}, started ${started}, new ${fresh}`,
          ),
        )
        await execution(w, socket, pane, ask("third"), "done-third")
        expect(
          liveEntry(w)!.conversation === started,
          `the execution after /resume ran in ${liveEntry(w)!.conversation}`,
        )

        await typePrompt(socket, pane, "/fork")
        await until("the /fork picker", async () => (await screen(socket, pane)).includes("Fork from Message"), 30_000)
        await herdr(socket, "pane.send_keys", { pane_id: pane, keys: ["enter"] })
        const forked = await reported("/fork", [started, fresh])
        await execution(w, socket, pane, ask("fourth"), "done-fourth")
        expect(liveEntry(w)!.conversation === forked, `the execution after /fork ran in ${liveEntry(w)!.conversation}`)
        expect(liveEntry(w)!.id === id, "a switch opened another vibest session")
      } finally {
        model.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "S14",
    title:
      "several repositories: each is its own Project (also from a subdirectory or a linked worktree); a nested repository and another clone of the same origin are other Projects; Pi runs in two repositories at once get worktrees of their own repository and their own answers",
    run: async (w) => {
      needs("pi", "herdr", "git")

      const git = async (cwd: string, ...args: Array<string>) => {
        const r = await w.run(cwd, ["git", ...args])
        expect(r.code === 0, `git ${args.join(" ")}: ${r.stderr}`)

        return r.stdout.trim()
      }

      const info = (cwd: string) => w.json<{ directory: string }>(["project", "add"], { cwd }).then((i) => i.directory)
      const shop = w.repository
      await fs.writeFile(path.join(shop, ".gitignore"), "vendor/\n")
      await git(shop, "add", ".gitignore")
      await git(shop, "commit", "-q", "-m", "ignore vendor")
      await git(shop, "push", "-q")
      const sdk = path.join(shop, "vendor", "sdk")
      await fs.mkdir(sdk, { recursive: true })
      await git(sdk, "init", "-q", "-b", "main")
      await git(sdk, "commit", "-q", "--allow-empty", "-m", "init")
      const admin = await project(w, "admin")
      const copy = path.join(w.root, "shop-copy")
      await git(w.root, "clone", "-q", w.origin, copy)
      const linked = path.join(w.root, "shop-wt")
      await git(shop, "worktree", "add", "-q", "--detach", linked)
      await fs.mkdir(path.join(shop, "src"))

      await w.ok(["server", "start"])
      const shopProject = await info(shop)
      const adminProject = await info(admin)
      expect(adminProject !== shopProject, "admin shares shop's Project")
      expect((await info(path.join(shop, "src"))) === shopProject, "shop/src is another Project")
      expect((await info(linked)) === shopProject, "a linked worktree of shop is another Project")
      expect(![shopProject, adminProject].includes(await info(sdk)), "the nested repository is shop's Project")
      expect(
        ![shopProject, adminProject].includes(await info(copy)),
        "another clone of shop's origin is shop's Project",
      )

      const model = heldModel()
      model.release()

      try {
        const env = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-repos", model.url)}`
        await w.freshServer()
        await w.entry({ cwd: shop })
        await w.entry({ cwd: admin })

        const run = async (cwd: string, task: string) =>
          (
            JSON.parse(
              await w.okViaEntry(["run", "--harness", "pi", "--env", env, "--", ask(task)], { cwd, timeoutMs: 60_000 }),
            ) as {
              sessionId: string
            }
          ).sessionId

        const [inShop, inAdmin] = await Promise.all([run(shop, "shop"), run(admin, "admin")])

        for (const [id, cwd, task, repo] of [
          [inShop!, shop, "shop", shop],
          [inAdmin!, admin, "admin", admin],
        ] as const) {
          await until(`the ${task} answer`, async () => (await replyOf(w, id, cwd)).includes(`done-${task}`), 90_000)
          const dir = row<{ d: string }>(w, "SELECT directory AS d FROM session WHERE id = ?", id)!.d
          expect(dir !== repo, `${task}'s run works in the checkout itself`)
          const common = await git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir")
          expect(common === (await fs.realpath(path.join(repo, ".git"))), `${task}'s worktree belongs to ${common}`)

          if (task === "shop")
            expect(
              !(await Bun.file(path.join(dir, "vendor", "sdk", ".git")).exists()),
              "shop's worktree holds vendor/sdk",
            )
          const other = task === "shop" ? admin : shop
          const listed = await w.json<{ data: Array<{ sessionId: string }> }>(["ls", "--stopped"], { cwd: other })
          expect(!listed.data.some((e) => e.sessionId === id), `${task}'s run is listed in the other repository`)
        }
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S69",
    title:
      "plain terminal: bare vibest --detach outside any runtime terminal starts the root session on herdr-core from defaultVibestRuntime in a commented vibest.json, on defaultVibestHarness Pi chosen as the default",
    run: async (w) => {
      needs("pi", "hc", "git")
      const model = heldModel()
      model.release()
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const piAgentDir = await piDir(w, "pi-s69", model.url)
      const core = await isolatedCore(w, piAgentDir, "s69")
      const config = path.join(w.vibestHome, "vibest.json")
      const before = await fs.readFile(config, "utf8").catch(() => undefined)
      const kept = before === undefined ? {} : (JSON.parse(before) as Schema.JsonObject)

      try {
        await fs.writeFile(
          config,
          `// S69\n${JSON.stringify({ ...kept, defaultVibestRuntime: "hc", defaultVibestHarness: "pi" }, null, 2)}\n`,
        )
        const repo = await project(w, "s69")
        const env = { PI_CODING_AGENT_DIR: piAgentDir }
        const plain = await w.run(repo, [binary, "--detach", "--agent", "coordinator"], { env, timeoutMs: 60_000 })
        expect(
          plain.code === 0 && /session \S+ is starting in herdr-core/.test(plain.stdout),
          `vibest exited ${plain.code}: ${plain.stdout}${plain.stderr}`,
        )

        type Listed = { agent: string; harness: string; routing?: { decisions: Record<string, string> } }

        const entry = await entryInLs<Listed>(w, repo, 60_000)
        expect(entry.harness === "pi", `root session harness ${entry.harness}`)
        expect(entry.routing?.decisions["harness"] === "default", `harness decided by ${JSON.stringify(entry.routing)}`)
        expect((await core.terminals()).length > 0, "no terminal in the isolated herdr-core")
      } finally {
        model.stop()
        await (before === undefined ? fs.rm(config, { force: true }) : fs.writeFile(config, before))
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "S42",
    title:
      "agent definitions: the root session is the coordinator and vibest run starts a general session; an unknown --agent is refused before any worktree is made",
    run: async (w) => {
      needs("pi", "herdr", "git")
      const model = heldModel()
      model.release()

      try {
        const env = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-agents", model.url)}`
        await w.freshServer()
        await w.entry({ cwd: w.repository })
        const worktrees = async () => (await fs.readdir(path.join(w.vibestHome, "worktrees")).catch(() => [])).length
        const before = await worktrees()
        const refused = await w.viaEntry(["run", "--agent", "nosuch", "--harness", "pi", "--env", env, "--", ask("no")])
        expect(
          refused.code !== 0 && refused.stderr.includes("nosuch"),
          `unknown agent: ${refused.code} ${refused.stderr}`,
        )
        expect((await worktrees()) === before, "a worktree was made for the unknown agent")
        const id = await runId(w, { harness: "pi", flags: ["--env", env], prompt: ask("yes") })
        expect(row<{ agent: string }>(w, "SELECT agent FROM session WHERE id = ?", id)?.agent === "general", "agent")
        expect(liveEntry(w)?.id !== undefined, "the root session is not the coordinator")
      } finally {
        model.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
