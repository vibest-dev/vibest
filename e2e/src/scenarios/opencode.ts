import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { ask, piDir, reply, text } from "../fake-model.ts"
import { expect, row, runtimeOf, Skip, until, type World } from "../world.ts"
import { hcKey } from "./cursor.ts"
import { recordingModel } from "./delivery.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { rexServer } from "./rex.ts"

type Listed = { harness: string; available: boolean; version?: string | null; minVersion?: string | null }

const CEILING = "the tool guard and reply collection are not available for opencode"

const requireOpencode = () => {
  if (!Bun.which("opencode")) throw new Skip("opencode not on PATH")
}

const taskModel = () =>
  recordingModel(async (messages) => {
    await Bun.sleep(1_000)
    const task = /done-(\w+)/.exec(text(messages.findLast((m) => m.role === "user")))?.[1]

    return reply(task ? `done-${task}\nstatus: completed` : "ok")
  })

const opencodeEnv = async (w: World, name: string, url: string) => {
  const root = path.join(w.root, name)

  const dirs = {
    OPENCODE_CONFIG_DIR: path.join(root, "config"),
    XDG_DATA_HOME: path.join(root, "data"),
    XDG_STATE_HOME: path.join(root, "state"),
    XDG_CACHE_HOME: path.join(root, "cache"),
  }

  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true })

  const config = {
    model: "fake/m",
    providers: {
      fake: {
        name: "Fake",
        env: ["VIBEST_E2E_FAKE_KEY"],
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: url },
        models: { m: { name: "M" } },
      },
    },
  }

  return Object.entries({
    ...dirs,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
    VIBEST_E2E_FAKE_KEY: "fake",
  }).flatMap(([key, value]) => ["--env", `${key}=${value}`])
}

const completed = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'", id)?.n ??
  0

const conversationOf = (w: World, id: string) =>
  row<{ c: string | null }>(
    w,
    "SELECT harness_session_id AS c FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1",
    id,
  )?.c ?? ""

type Pane = {
  readonly screen: (id: string) => Promise<string>
  readonly type: (id: string, text: string) => Promise<void>
  readonly argv: (id: string) => Promise<string>
}

const sessionFlow = async (
  w: World,
  input: {
    readonly repo: string
    readonly pane: Pane
    readonly model: ReturnType<typeof taskModel>
    readonly run: (args: ReadonlyArray<string>) => Promise<string>
    readonly env?: Record<string, string>
  },
) => {
  const { pane, model } = input
  const vibest = (args: ReadonlyArray<string>) => w.ok(args, { cwd: input.repo, ...(input.env && { env: input.env }) })

  const ran = JSON.parse(
    await input.run(["run", "opencode", ...(await opencodeEnv(w, "opencode", model.url)), "--", ask("one")]),
  ) as {
    id: string
    notes?: Array<string>
  }

  const { id } = ran
  expect(ran.notes?.some((n) => n.includes(CEILING)) === true, `vibest run printed: ${JSON.stringify(ran)}`)

  const shown = (what: string, ok: () => boolean | Promise<boolean>) =>
    until(what, ok, 120_000).catch(async (e: Error) => {
      throw new Error(`${e.message}; its screen:\n${(await pane.screen(id)).slice(-2000)}`)
    })

  await shown("the first execution completed", () => completed(w, id) === 1)
  const conversation = conversationOf(w, id)
  const argv = await pane.argv(id)
  expect(conversation !== "" && argv.includes(`ses_${conversation}`), `conversation ${conversation}, argv ${argv}`)
  expect((await vibest(["peek", id])).includes("done-one"), "peek after the first task")

  await vibest(["send", id, "--", ask("two")])
  await shown("the sent message's execution completed", () => completed(w, id) === 2)
  expect((await vibest(["peek", id])).includes("done-two"), "peek after the send")

  await pane.type(id, "a draft the user left OCDRAFT")
  await Bun.sleep(1_500)
  await vibest(["send", id, "--", ask("three")])
  await shown("the message sent over a draft completed", () => completed(w, id) === 3)
  const typed = text(model.requests.findLast((m) => text(m.at(-1)).includes("done-three"))?.at(-1))
  expect(typed !== "" && !typed.includes("OCDRAFT"), `the message reached opencode as: ${typed}`)

  return id
}

const checks: ReadonlyArray<Check> = [
  {
    id: "H19",
    tier: "agent",
    title:
      "OpenCode: loaded by default and listed available with its installed version and minimum 2.1.0; its models come from opencode models without a model turn",
    run: async (w) => {
      requireOpencode()
      const listed = await w.json<Array<Listed>>(["harness", "ls"], { timeoutMs: 120_000 })
      const found = listed.find((h) => h.harness === "opencode")
      expect(
        found?.available === true && found.minVersion === "2.1.0" && /^2\.\d+\.\d+/.test(found.version ?? ""),
        `harness ls: ${JSON.stringify(found)}`,
      )

      const models = await w.json<{ models: Array<{ harness: string; provider: string; model: string }> }>(
        ["harness", "models", "opencode"],
        { timeoutMs: 120_000 },
      )

      expect(
        models.models.length > 0 && models.models.every((m) => m.harness === "opencode" && m.provider !== ""),
        `models: ${JSON.stringify(models).slice(0, 500)}`,
      )
    },
  },
  {
    id: "H20",
    tier: "agent",
    covers: ["H18"],
    title:
      "OpenCode on herdr-core: vibest run opencode prints the ceiling note, starts opencode with -s ses_<its conversation> and completes on its OSC 7501 idle; a send while idle is typed and completes; a draft in its input box is cleared first",
    run: async (w) => {
      requireOpencode()

      if (!Bun.which("hc")) throw new Skip("hc not on PATH")
      const model = taskModel()
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const core = await isolatedCore(w, w.config.pi, "oc-hc")
      const repo = await project(w, "oc-hc")
      const address = (id: string) => (runtimeOf(w, id).id ?? "").split("@")[0] ?? ""

      try {
        await w.entry({
          cwd: repo,
          runtime: "hc",
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          name: "oc-hc-entry",
        })
        await sessionFlow(w, {
          repo,
          model,
          run: (args) =>
            w.okViaEntry([...args.slice(0, 2), "--runtime", "hc", ...args.slice(2)], { cwd: repo, timeoutMs: 120_000 }),
          pane: {
            screen: async (id) => (await core.hc("read", address(id))).stdout,
            type: async (id, typed) => {
              const r = await core.hc("keys", address(id), ...[...typed].map(hcKey))
              expect(r.code === 0, `hc keys: ${r.stderr}${r.stdout}`)
            },
            argv: async (id) => (await core.hc("get", address(id), "--json")).stdout,
          },
        })
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "H21",
    tier: "agent",
    covers: ["H18"],
    title:
      "OpenCode on Rex: vibest run opencode prints the ceiling note, starts opencode with -s ses_<its conversation> and completes on its OSC 7501 idle; a send while idle is typed and completes; a draft in its input box is cleared first",
    run: async (w) => {
      requireOpencode()

      if (!Bun.which("pi")) throw new Skip("pi not on PATH")
      const model = taskModel()
      const rex = await rexServer(w, { PI_CODING_AGENT_DIR: await piDir(w, "pi-oc-rex", model.url) })

      try {
        await w.freshServer({ env: rex.env })
        const repo = await project(w, "oc-rex")
        await w.ok(["--runtime", "rex", "--detach", "--harness", "pi"], { cwd: repo, env: rex.env, timeoutMs: 120_000 })
        await until("the entry session", async () => (await w.entryOf(repo)) !== undefined, 120_000)
        const block = (id: string) => runtimeOf(w, id).id ?? ""

        await sessionFlow(w, {
          repo,
          model,
          env: rex.env,
          run: (args) => w.okViaEntry(args, { cwd: repo, asIs: true, timeoutMs: 120_000 }),
          pane: {
            screen: (id) => rex.screen(block(id)),
            type: async (id, typed) => {
              const [session, blockId] = block(id).split("/")
              const r = await rex.rex(["send", "-s", session!, "-b", blockId!], typed)
              expect(r.code === 0, `rex send: ${r.stderr}${r.stdout}`)
            },
            argv: async (id) => {
              const [session, blockId] = block(id).split("/")

              const info = await rex.api<{ foreground?: { pid?: number } }>("block.method", {
                session_id: session!,
                block_id: blockId!,
                method: "process",
                args: {},
              })

              return (await w.run(repo, ["ps", "-o", "args=", "-p", String(info.foreground?.pid ?? 0)])).stdout
            },
          },
        })
      } finally {
        model.stop()
        await w.stopServer()
        await rex.stop()
      }
    },
  },
]

export default checks
