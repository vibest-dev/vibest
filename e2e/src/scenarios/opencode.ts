import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import {
  entryRun,
  heldReplies,
  type Message,
  piDir,
  reply,
  slowReply,
  sseHeaders,
  text,
  toolCall,
} from "../fake-model.ts"
import { type HarnessInfo, type HarnessModel, usable } from "../harness-info.ts"
import { followingText } from "../live-text.ts"
import { askedOf } from "../requests.ts"
import { expect, needs, row, rows, runId, SESSIONS, Skip, until, type World } from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { entryInRex, rexServer } from "./rex.ts"
import { terminalControls } from "./terminal.ts"

type Runtime = "hc" | "rex"

type Execution = { id: number; outcome: string | null; reply: string | null; failure: string | null }

const lastUser = (messages: ReadonlyArray<Message>) => text(messages.findLast((m) => m.role === "user"))

const COLOR = {
  question: "Which color?",
  header: "Color",
  options: [
    { label: "Red", description: "Warm" },
    { label: "Blue", description: "Cold" },
  ],
}

const SIZES = {
  question: "Which sizes?",
  header: "Sizes",
  multiple: true,
  options: [
    { label: "Small", description: "A cup" },
    { label: "Large", description: "A bucket" },
  ],
}

const fakeOpenCodeModel = (ran: string) => {
  const requests: Array<Array<Message>> = []
  const models: Array<{ model: string; task: string }> = []
  const held = heldReplies()
  let childDone = false

  const answer = async (messages: Array<Message>, signal: AbortSignal) => {
    const task = lastUser(messages)
    const toolDone = messages.at(-1)?.role === "tool"

    if (task.includes("background-result")) return reply("OC-BACKGROUND")

    if (task.includes("oc-first")) return reply("OC-FIRST-DONE")

    if (task.includes("oc-ping")) return reply("OC-PONG")

    if (task.includes("oc-steer-mark")) return reply("OC-STEERED")

    if (task.includes("oc-work"))
      return toolDone
        ? reply("OC-WORK-DONE")
        : toolCall("call-work", "shell", { command: "sleep 5", description: "work" })

    if (task.includes("oc-kidwork")) {
      await Bun.sleep(3_000)
      childDone = true

      return reply("CHILD-DONE")
    }

    if (task.includes("oc-spawn"))
      return toolDone
        ? reply("OC-PARENT-DONE")
        : toolCall("call-spawn", "subagent", { agent: "general", description: "child task", prompt: "oc-kidwork" })

    if (task.includes("oc-guard"))
      return toolDone
        ? reply("OC-GUARD-DONE")
        : toolCall("call-guard", "shell", {
            command: `curl --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/opencode/ready > ${ran}`,
            description: "ask vibestd",
          })

    if (task.includes("oc-hold")) {
      await Bun.sleep(120_000).then(
        () => undefined,
        () => undefined,
      )

      return signal.aborted ? "" : reply("OC-HOLD-DONE")
    }

    if (task.includes("oc-grow") && text(messages[0]).includes("OpenCode"))
      return slowReply(
        { reasoning_content: "Look" },
        { reasoning_content: " first" },
        { content: "GROWN" },
        { content: "-u" },
        { content: "p" },
      )

    const written = /ocwrite(\w+)/.exec(task)?.[1]

    if (written !== undefined)
      return text(messages[0]).includes("OpenCode") ? held.write(`WRITTEN-${written}`) : reply("A title")

    if (task.includes("oc-child"))
      return toolDone
        ? reply("OC-PARENT-DONE")
        : toolCall("call-child", "subagent", { agent: "general", description: "child task", prompt: "oc-search" })

    if (task.includes("oc-search"))
      return toolDone ? reply("OC-SEARCHED") : toolCall(`call-${requests.length}`, "websearch", { query: "vibest" })

    if (task.includes("oc-ask"))
      return toolDone
        ? reply("OC-ANSWERED")
        : toolCall(`call-${requests.length}`, "question", {
            questions: task.includes("both") ? [COLOR, SIZES] : [COLOR],
          })

    if (task.includes("oc-resume"))
      return reply(messages.some((m) => text(m).includes("oc-first")) ? "OC-REMEMBERS" : "OC-FORGOT")

    return reply("ok")
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [], model = "" } = (await req.json()) as { messages?: Array<Message>; model?: string }
      const entryAnswer = entryRun(messages)

      if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
      requests.push(messages)
      models.push({ model, task: lastUser(messages) })

      if (lastUser(messages).includes("oc-fail"))
        return Response.json(
          { error: { message: "the fake model refuses oc-fail", type: "invalid_request_error" } },
          { status: 400 },
        )

      return new Response(await answer(messages, req.signal), { headers: sseHeaders })
    },
  })

  return {
    requests,
    models,
    childDone: () => childDone,
    finish: held.finish,
    url: `http://127.0.0.1:${server.port}/v1`,
    stop: () => server.stop(true),
  }
}

interface ProviderConfig {
  readonly providers: Readonly<
    Record<
      string,
      {
        readonly name: string
        readonly package: string
        readonly settings: { readonly baseURL: string; readonly apiKey: string }
        readonly models: Readonly<Record<string, { readonly name: string }>>
      }
    >
  >
  readonly model?: string
  readonly policies?: ReadonlyArray<{ readonly action: string; readonly resource: string; readonly effect: string }>
}

const fakeProvider = (url: string): ProviderConfig => ({
  providers: {
    fake: {
      name: "Fake",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: url, apiKey: "fake" },
      models: { m: { name: "M" } },
    },
  },
  model: "fake/m",
})

const twoModelsNoDefault = (url: string): ProviderConfig => ({
  providers: {
    fake: {
      name: "Fake",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: url, apiKey: "fake" },
      models: { a: { name: "A" }, b: { name: "B" } },
    },
  },
  policies: [{ action: "provider.use", resource: "opencode", effect: "deny" }],
})

const glmProvider = (baseURL: string): ProviderConfig => ({
  providers: {
    glm: {
      name: "GLM",
      package: "@opencode/ai/providers/anthropic-compatible",
      settings: { baseURL, apiKey: "{env:FX_TCPA_KEY}" },
      models: { "glm-5.4": { name: "GLM 5.4" } },
    },
  },
  model: "glm/glm-5.4",
})

const openCodeEnv = async (w: World, name: string, provider: ProviderConfig): Promise<Record<string, string>> => {
  const dir = path.join(w.root, `opencode-${name}`)
  const config = path.join(dir, "opencode.json")

  const xdg = Object.fromEntries(
    ["CONFIG", "DATA", "STATE", "CACHE"].map((kind) => [`XDG_${kind}_HOME`, path.join(dir, kind.toLowerCase())]),
  )

  for (const d of Object.values(xdg)) await fs.mkdir(d, { recursive: true })
  await fs.writeFile(config, JSON.stringify(provider))

  return { OPENCODE_CONFIG: config, ...xdg }
}

const openCodeWorld = async (w: World, runtime: Runtime, name: string, provider?: (url: string) => ProviderConfig) => {
  needs("opencode", ...(runtime === "hc" ? ["hc", "pi"] : ["pi"]))
  const ran = path.join(w.root, `${name}-ran.txt`)
  const model = fakeOpenCodeModel(ran)
  const env = await openCodeEnv(w, name, (provider ?? fakeProvider)(model.url))
  const repo = await project(w, name)
  await w.stopServer()

  const placed = async () => {
    if (runtime === "hc") {
      const core = await isolatedCore(w, w.config.pi, name, env)
      w.ownRuntimes.add("hc")
      await w.entry({
        cwd: repo,
        runtime: "hc",
        extra: ["--runtime", "hc"],
        processEnv: { XDG_DATA_HOME: env.XDG_DATA_HOME },
        hc: { run: core.hc },
        name: `${name}-entry`,
      })

      return { cliEnv: {}, runFlags: ["--runtime", "hc"], asIs: false, stop: () => core.stop(), core }
    }

    const rex = await rexServer(w, { PI_CODING_AGENT_DIR: await piDir(w, `pi-${name}`, model.url), ...env })
    await w.freshServer({ env: rex.env })
    await entryInRex(w, rex, repo, [])

    return { cliEnv: rex.env, runFlags: [], asIs: true, stop: () => rex.stop(), core: undefined }
  }

  const at = await placed()

  const start = (task: string, flags: ReadonlyArray<string> = []) =>
    runId(
      w,
      { harness: "opencode", flags: [...at.runFlags, ...flags], prompt: task },
      { cwd: repo, asIs: at.asIs, timeoutMs: 120_000 },
    )

  const executions = (id: string) =>
    rows<Execution>(w, "SELECT id, outcome, reply, failure FROM execution WHERE session_id = ? ORDER BY id", id)

  const ended = (id: string, n: number) => {
    const all = executions(id)

    return all.length === n && all.at(-1)!.outcome != null
  }

  const send = (id: string, message: string) => w.ok(["send", id, "--", message], { cwd: repo, env: at.cliEnv })

  const close = async (ids: ReadonlyArray<string>) => {
    for (const id of ids) await w.vibest(["archive", id], { cwd: repo, env: at.cliEnv, timeoutMs: 60_000 })
    await w.stopServer()
    await at.stop()
    model.stop()
  }

  return { model, ran, repo, cliEnv: at.cliEnv, core: at.core, start, executions, ended, send, close }
}

const shown = (o: Awaited<ReturnType<typeof openCodeWorld>>, id: string) =>
  JSON.stringify({ executions: o.executions(id), lastRequest: o.model.requests.at(-1)?.map(text).slice(-3) })

const fullIntegration = (runtime: Runtime): Check => ({
  id: `H19-${runtime}`,
  title: `OpenCode on ${runtime === "hc" ? "herdr-core" : "Rex"} with vibest's plugin: the first task completes with its reply, and every request carries vibest's system prompt, also after a resume; a send is delivered as the next execution; a shell call vibest's guard refuses does not run and the session goes on; after vibest stop a send resumes the same OpenCode session, which still has its history; vibest interrupt ends an execution interrupted through the plugin, and a send right after it is one turn with the interrupted message still in the history; a provider error fails the execution naming it, and the next send completes`,
  run: async (w) => {
    const o = await openCodeWorld(w, runtime, `oc${runtime}`)
    const ids: Array<string> = []

    try {
      const id = await o.start("oc-first")
      ids.push(id)

      const wait = (what: string, n: number, ms = 120_000) =>
        until(what, () => o.ended(id, n), ms).catch((e: Error) => {
          throw new Error(`${e.message}: ${shown(o, id)}`)
        })

      await wait("the first execution", 1, 180_000)
      expect(
        o.executions(id)[0]!.outcome === "completed" && o.executions(id)[0]!.reply === "OC-FIRST-DONE",
        `first: ${shown(o, id)}`,
      )
      expect(
        o.model.models.filter((m) => m.task.includes("oc-first")).every((m) => m.model === "m") &&
          o.model.models.some((m) => m.task.includes("oc-first")),
        `the launch prompt ran on another model: ${JSON.stringify(o.model.models)}`,
      )

      await o.send(id, "oc-guard")
      await wait("the guarded execution", 2)
      const guarded = o.executions(id)[1]!

      const toolResult = o.model.requests
        .filter((m) => lastUser(m).includes("oc-guard"))
        .flat()
        .find((m) => m.role === "tool")

      expect(guarded.outcome === "completed" && guarded.reply === "OC-GUARD-DONE", `guard: ${shown(o, id)}`)
      expect(
        !(await fs.exists(o.ran)) && /vibestd|vibest\.sock|refus/i.test(text(toolResult)),
        `the refused command ran or the refusal was not the tool's result: ${text(toolResult)}`,
      )

      const conversation = row<{ c: string | null }>(
        w,
        `SELECT s.harness_session_id AS c FROM ${SESSIONS} s WHERE id = ?`,
        id,
      )?.c

      await w.ok(["stop", id], { cwd: o.repo, env: o.cliEnv, timeoutMs: 60_000 })
      await o.send(id, "oc-resume")
      await wait("the resumed execution", 3, 180_000)
      const resumed = o.executions(id)[2]!
      expect(resumed.outcome === "completed" && resumed.reply === "OC-REMEMBERS", `resume: ${shown(o, id)}`)
      expect(
        row<{ c: string | null }>(w, `SELECT s.harness_session_id AS c FROM ${SESSIONS} s WHERE id = ?`, id)?.c ===
          conversation,
        "the resumed session has another OpenCode session id",
      )

      for (const task of ["oc-first", "oc-resume"]) {
        const asked = o.model.requests.filter((m) => text(m[0]).includes("OpenCode") && lastUser(m).includes(task))
        expect(
          asked.length > 0 &&
            asked.every((m) =>
              m
                .filter((part) => part.role === "system")
                .map(text)
                .join("\n")
                .includes(`Session: ${id}`),
            ),
          `${task}: vibest's system prompt did not reach the model`,
        )
      }

      await o.send(id, "oc-hold")
      await until("the held request", () => o.model.requests.some((m) => text(m.at(-1)).includes("oc-hold")), 60_000)
      await w.ok(["interrupt", id], { cwd: o.repo, env: o.cliEnv, timeoutMs: 60_000 })

      await o.send(id, "oc-fail")
      await wait("the failed execution", 5, 180_000)
      expect(o.executions(id)[3]!.outcome === "interrupted", `interrupt: ${shown(o, id)}`)
      const failed = o.executions(id)[4]!
      expect(failed.outcome === "failed" && (failed.failure ?? "") !== "", `failure: ${shown(o, id)}`)

      const failedRequest =
        o.model.requests.findLast((m) => text(m[0]).includes("OpenCode") && lastUser(m).includes("oc-fail")) ?? []

      expect(
        failedRequest.some((m) => m.role === "user" && text(m).includes("oc-hold")) &&
          failedRequest.filter((m) => m.role === "user" && text(m).includes("oc-fail")).length === 1,
        `the interrupted message left OpenCode's history, or the send after it is not one turn: ${JSON.stringify(failedRequest.map(text))}`,
      )

      await o.send(id, "oc-after")
      await wait("the execution after the failure", 6)
      expect(o.executions(id)[5]!.outcome === "completed", `after the failure: ${shown(o, id)}`)
    } finally {
      await o.close(ids)
    }
  },
})

const listed: Check = {
  id: "H18",
  title: "opencode is listed with its version and models from opencode models",
  run: async (w) => {
    if (!Bun.which("opencode", { PATH: w.env().PATH ?? "" })) throw new Skip("opencode is not on PATH")
    await w.ok(["server", "start"])

    const entries = (await w.json<{ data: Array<HarnessInfo> }>(["harness", "ls"], { timeoutMs: 120_000 })).data

    const entry = entries.find((h) => h.harnessId === "opencode")
    expect(entry?.binary === "opencode" && usable(entry) && !!entry.version, `harness ls: ${JSON.stringify(entry)}`)

    const models = (
      await w.json<{ data: Array<HarnessModel> }>(["harness", "models", "opencode"], { timeoutMs: 120_000 })
    ).data

    expect(
      models.some((m) => !!m.provider && m.modelId !== ""),
      `opencode models: ${JSON.stringify(models).slice(0, 400)}`,
    )
  },
}

const draftAndChild: Check = {
  id: "H20",
  title:
    "OpenCode on herdr-core with vibest's plugin: a draft typed in OpenCode's input box stays there, unsent, while a send is delivered as its own execution, shown with its Message from header; another session's message shows that header alone and reaches the model whole; a subagent's child session finishing does not end the parent's execution or give it the child's reply",
  run: async (w) => {
    const o = await openCodeWorld(w, "hc", "ocadv")
    const terminal = terminalControls(w, o.core, "")
    const ids: Array<string> = []

    try {
      const id = await o.start("oc-first")
      ids.push(id)

      const wait = (what: string, n: number, ms = 120_000) =>
        until(what, () => o.ended(id, n), ms).catch((e: Error) => {
          throw new Error(`${e.message}: ${shown(o, id)}`)
        })

      await wait("the first execution", 1, 180_000)

      await o.send(id, "oc-spawn")
      await wait("the parent execution", 2)
      expect(o.executions(id)[1]!.reply === "OC-PARENT-DONE", `parent: ${shown(o, id)}`)
      await until("the child session to finish", () => o.model.childDone(), 60_000)
      await Bun.sleep(5_000)
      expect(
        o.executions(id).every((e) => e.reply !== "CHILD-DONE") && o.executions(id)[1]!.outcome === "completed",
        `a child's end reached the parent: ${shown(o, id)}`,
      )

      const settled = o.executions(id).length
      await until("the session to be idle", () => o.ended(id, settled), 60_000)
      await terminal.typeText(id, "my draft")
      await until("the draft on screen", async () => (await terminal.screen(id)).includes("my draft"), 20_000)
      await o.send(id, "oc-ping")
      await wait("the delivered execution", settled + 1)
      expect(o.executions(id)[settled]!.reply === "OC-PONG", `delivery: ${shown(o, id)}`)
      expect((await terminal.screen(id)).includes("my draft"), "the draft left OpenCode's input box")
      const screen = await terminal.screen(id)
      expect(screen.includes("Message from User"), `no sender header on screen: ${screen}`)
      expect(
        !o.model.requests.some((m) => m.some((x) => text(x).includes("my draft"))),
        "the draft was sent to the model",
      )

      await w.okViaEntry(["send", id, "--", "oc-ping from an agent"], { cwd: o.repo })
      await wait("the agent's message as an execution", settled + 2)
      expect(o.executions(id)[settled + 1]!.reply === "OC-PONG", `the agent's message: ${shown(o, id)}`)
      expect(
        o.model.requests.some(
          (m) => lastUser(m).includes("<vibest-agent-message>") && lastUser(m).includes("oc-ping from an agent"),
        ),
        `the model did not get the agent's message: ${shown(o, id)}`,
      )
      const told = await terminal.screen(id)
      expect(
        told.includes("Message from @Coordinator") && !told.includes("oc-ping from an agent"),
        `the agent's message does not show its header alone: ${told}`,
      )
    } finally {
      await o.close(ids)
    }
  },
}

const realModel: Check = {
  id: "H21",
  tier: "agent",
  title:
    "OpenCode (real model GLM 5.4) on herdr-core with vibest's plugin: the first task and a later send each complete with the model's reply",
  run: async (w) => {
    const baseURL = process.env.VIBEST_E2E_GLM_URL

    if (!process.env.FX_TCPA_KEY || !baseURL) throw new Skip("FX_TCPA_KEY or VIBEST_E2E_GLM_URL is not set")
    const o = await openCodeWorld(w, "hc", "ocglm", () => glmProvider(baseURL))
    const ids: Array<string> = []

    try {
      const id = await o.start("Reply with exactly the word GLM-FIRST and nothing else. Do not use any tools.")
      ids.push(id)
      await until("the first execution", () => o.ended(id, 1), 300_000)
      const first = o.executions(id)[0]!
      expect(first.outcome === "completed" && (first.reply ?? "").includes("GLM-FIRST"), `first: ${shown(o, id)}`)

      await o.send(id, "Reply with exactly the word GLM-SECOND and nothing else. Do not use any tools.")
      await until("the delivered execution", () => o.ended(id, 2), 300_000)
      const second = o.executions(id)[1]!
      expect(second.outcome === "completed" && (second.reply ?? "").includes("GLM-SECOND"), `second: ${shown(o, id)}`)
    } finally {
      await o.close(ids)
    }
  },
}

const resumeKeepsModel: Check = {
  id: "H22",
  title:
    "OpenCode on herdr-core with vibest's plugin, no model named and none configured: after another session ran on a different model, a send that resumes the first session runs on the first session's model",
  run: async (w) => {
    const o = await openCodeWorld(w, "hc", "ocmodel", twoModelsNoDefault)
    const ids: Array<string> = []
    const modelOf = (task: string) => o.model.models.findLast((m) => m.task.includes(task))?.model

    try {
      const first = await o.start("oc-a-first")
      ids.push(first)
      await until("the first session's execution", () => o.ended(first, 1), 180_000)
      const firstModel = modelOf("oc-a-first")
      expect(firstModel === "a" || firstModel === "b", `first: ${JSON.stringify(o.model.models)}`)
      await w.ok(["stop", first], { cwd: o.repo, env: o.cliEnv, timeoutMs: 60_000 })

      const otherModel = firstModel === "a" ? "b" : "a"
      const otherConfig = path.join(w.root, "opencode-ocmodel-other.json")
      await fs.writeFile(
        otherConfig,
        JSON.stringify({ ...twoModelsNoDefault(o.model.url), model: `fake/${otherModel}` }),
      )
      const second = await o.start("oc-b-first", ["--env", `OPENCODE_CONFIG=${otherConfig}`])
      ids.push(second)
      await until("the second session's execution", () => o.ended(second, 1), 180_000)
      expect(modelOf("oc-b-first") === otherModel, `second: ${JSON.stringify(o.model.models)}`)

      await o.send(first, "oc-a-resumed")
      await until("the resumed execution", () => o.ended(first, 2), 180_000)
      expect(
        modelOf("oc-a-resumed") === firstModel,
        `the resumed session left its model ${firstModel}: ${JSON.stringify(o.model.models)}`,
      )
    } finally {
      await o.close(ids)
    }
  },
}

const steered: Check = {
  id: "S85-opencode",
  covers: ["S85"],
  title:
    "OpenCode on herdr-core with vibest's plugin: a vibest send --steer during a tool call reaches the model in the same execution, nothing is interrupted, and a plain send made at the same time is delivered after it ends, in the next execution",
  run: async (w) => {
    const o = await openCodeWorld(w, "hc", "ocsteer")
    const ids: Array<string> = []

    try {
      const id = await o.start("oc-first")
      ids.push(id)

      const wait = (what: string, n: number, ms = 120_000) =>
        until(what, () => o.ended(id, n), ms).catch((e: Error) => {
          throw new Error(`${e.message}: ${shown(o, id)}`)
        })

      await wait("the first execution", 1, 180_000)
      await o.send(id, "oc-work")
      await until("the tool call", () => o.model.requests.some((m) => lastUser(m).includes("oc-work")), 60_000)
      await w.ok(["send", "--steer", id, "--", "oc-steer-mark"], { cwd: o.repo, env: o.cliEnv, timeoutMs: 60_000 })
      await o.send(id, "oc-ping")
      await wait("the execution after the steered one", 3)

      const [, work, next] = o.executions(id)

      const steer = row<{ execution: number | null }>(
        w,
        "SELECT recipient_execution_id AS execution FROM inbox WHERE recipient_session_id = ? AND delivery = 'steer'",
        id,
      )

      expect(
        work?.outcome === "completed" && work.reply === "OC-STEERED" && steer?.execution === work.id,
        `the steer did not join the working execution: ${shown(o, id)} steer ${JSON.stringify(steer)}`,
      )
      expect(next?.outcome === "completed" && next.reply === "OC-PONG", `the plain send: ${shown(o, id)}`)
    } finally {
      await o.close(ids)
    }
  },
}

const written: Check = {
  id: "S97-opencode",
  covers: ["S97"],
  title:
    "OpenCode on herdr-core with vibest's plugin: a client sees that OpenCode thinks, then the text grow while OpenCode writes it, and only the newest: a steer that keeps it going starts anew, and so does another conversation in the same terminal",
  run: async (w, evidence) => {
    const o = await openCodeWorld(w, "hc", "ocwritten")
    const at = { cwd: o.repo, env: o.cliEnv }
    const terminal = terminalControls(w, o.core, "")
    const ids: Array<string> = []

    try {
      const id = await o.start("ocwriteone")
      ids.push(id)

      await followingText(w, id, at, path.join(evidence, "S97-opencode-live.txt"), async (live) => {
        await live.only("WRITTEN-one")
        await w.ok(["send", "--steer", id, "--", "ocwritetwo"], { ...at, timeoutMs: 60_000 })
        await Bun.sleep(3_000)
        o.model.finish()
        await live.only("WRITTEN-two")
        expect(o.executions(id).length === 1, `the steer started another execution: ${shown(o, id)}`)
        o.model.finish()
        await until("the first execution", () => o.ended(id, 1), 60_000)
        await live.recorded("WRITTEN-one", "WRITTEN-two")

        await o.send(id, "oc-grow")
        await live.only("GROWN-up")
        await live.recorded("WRITTEN-one", "WRITTEN-two", "GROWN-up")
        await live.grew("WRITTEN-one", "WRITTEN-two", "", "()", "GROWN", "GROWN-u", "GROWN-up", "")

        await terminal.pressKeys(id, ["ctrl+x", "n"])
        await Bun.sleep(2_000)
        await terminal.typeText(id, "ocwritethree")
        await until("the task typed", async () => (await terminal.screen(id)).includes("ocwritethree"), 20_000)
        await terminal.pressKeys(id, ["enter"])
        await live.only("WRITTEN-three")
        o.model.finish()
        await live.recorded("WRITTEN-three")
      })
    } finally {
      await o.close(ids)
    }
  },
}

const questions: Check = {
  id: "S96-opencode",
  covers: ["S96"],
  title:
    "OpenCode on herdr-core with vibest's plugin: its questions and its consent to search the web are listed while its terminal shows them and the session needs an answer; an answer through the api, also with own words, closes the form and OpenCode goes on with it, and an answer in the terminal empties the list; the question of its subagent is listed under the subagent's name",
  run: async (w, evidence) => {
    const o = await openCodeWorld(w, "hc", "ocask")
    const at = { cwd: o.repo, env: o.cliEnv }
    const terminal = terminalControls(w, o.core, "")
    const ids: Array<string> = []

    try {
      const id = await o.start("oc-ask both")
      ids.push(id)
      const asked = askedOf(w, id, at, () => terminal.screen(id))
      let turns = 0

      const told = async (question: string) => {
        turns += 1
        await until("the answered execution", () => o.ended(id, turns), 60_000).catch((e: Error) => {
          throw new Error(`${e.message}: ${shown(o, id)}`)
        })
        await asked.none(question)

        return text(o.model.requests.findLast((m) => m.at(-1)?.role === "tool")?.at(-1))
      }

      try {
        await asked.shown("Which color?")
        await asked.answer(["Blue"], ["Small", "A bath"])
        const both = await told("Which color?")
        expect(
          both.includes('"Which color?"="Blue"') && both.includes('"Which sizes?"="Small, A bath"'),
          `the answers through the api: ${both}`,
        )

        await o.send(id, "oc-ask one")
        await asked.shown("Which color?")
        await terminal.pressKeys(id, ["down", "enter"])
        const one = await told("Which color?")
        expect(one.includes('"Which color?"="Blue"'), `the answer in the terminal: ${one}`)

        await o.send(id, "oc-ask one")
        await asked.shown("Which color?")
        await asked.decline("Take any color")
        const declined = await told("Which color?")
        expect(declined.includes("Take any color"), `the declined question: ${declined}`)

        const consent = "Allow OpenCode to search the web for up-to-date information?"
        await o.send(id, "oc-search first")
        await asked.shown(consent)
        await terminal.pressKeys(id, ["esc"])
        await told(consent)

        await o.send(id, "oc-child")
        await asked.shown(consent)
        const [form] = await asked.open()
        expect(
          form?.fields[0]?.custom !== true && form?.metadata.subagent === "general",
          `the consent asked by a subagent: ${JSON.stringify(form)}`,
        )
        await asked.answer(["Disable web search"])
        await until(
          "the parent hears of its subagent",
          () => o.model.requests.some((m) => lastUser(m).includes("background-result")),
          30_000,
        )
        await until("the parent rests", () => o.executions(id).every((each) => each.outcome !== null), 30_000)
        await asked.none(consent)
        turns = o.executions(id).length

        await o.send(id, "oc-search again")
        await told(consent)
      } finally {
        await asked.note("the end")
        await asked.write(evidence, "S96-opencode")
        const listed = await w.ok(["api", "experimental.session.message.list", "--session-id", id], at)
        await w.writeEvidence(path.join(evidence, "S96-opencode-messages.json"), listed)
      }
    } finally {
      await o.close(ids)
      const data = path.join(w.root, "opencode-ocask", "data", "opencode")
      const kept = path.join(evidence, "S96-opencode-data")
      await fs.mkdir(kept, { recursive: true })

      for (const name of (await fs.readdir(data)).filter((each) => each.startsWith("opencode.db")))
        await fs.copyFile(path.join(data, name), path.join(kept, name))
    }
  },
}

const checks: ReadonlyArray<Check> = [
  listed,
  steered,
  written,
  questions,
  fullIntegration("hc"),
  fullIntegration("rex"),
  draftAndChild,
  resumeKeepsModel,
  realModel,
]

export default { source: import.meta.filename, checks }
