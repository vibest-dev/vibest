import fs from "node:fs/promises"
import path from "node:path"
import zlib from "node:zlib"

import type { Entry } from "@vibest/schema/entry"
import type { Session } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import type { Schema } from "effect"

import type { Check } from "../check.ts"
import { type Message, reply, sseHeaders, text } from "../fake-model.ts"
import { sessionChat } from "../session-chat.ts"
import { expect, needs, row, runId, until, type World } from "../world.ts"
import { piShadow } from "../world/shadow.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { statusCore, type StatusCore, type StatusHarness } from "./terminal-status.ts"

const seesAndThinks = { input: ["text", "image"], reasoning: true, contextWindow: 100_000, maxTokens: 1_000 }

const started: Record<StatusHarness, (w: World, core: StatusCore) => Promise<string>> = {
  claude: (_w, { worker }) => worker("claude"),
  pi: async (w, { model, worker }) => {
    const folder = await piShadow(path.join(w.root, "pi-status"), "first-run", {})
    await fs.writeFile(
      path.join(folder, "models.json"),
      JSON.stringify({
        providers: {
          fake: {
            baseUrl: model.url + "/v1",
            apiKey: "fake",
            api: "openai-completions",
            models: ["m", "m2"].map((id) => ({ id, ...seesAndThinks })),
          },
        },
      }),
    )

    return worker("pi", ["--provider", "fake", "--model", "m", "--env", "PI_CODING_AGENT_DIR=" + folder])
  },
  opencode: (_w, { worker }) => worker("opencode"),
}

const reading: Record<StatusHarness, (file: string) => { tool: string; input: Schema.JsonObject }> = {
  claude: (file) => ({ tool: "Read", input: { file_path: file } }),
  pi: (file) => ({ tool: "read", input: { path: file } }),
  opencode: (file) => ({ tool: "read", input: { path: file } }),
}

const photo = (side: number) => {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(zlib.crc32(body))

    return Buffer.concat([size, body, sum])
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(side, 0)
  header.writeUInt32BE(side, 4)
  header.set([8, 2], 8)
  const row = 1 + side * 3
  const pixels = Buffer.alloc(side * row)

  for (let y = 0; y < side; y++) crypto.getRandomValues(pixels.subarray(y * row + 1, (y + 1) * row))

  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const namesOf = (message: typeof Transcript.InboxMessage.Encoded | undefined) =>
  (message?.files ?? []).map(({ filename }) => filename).join()

const sent = (id: string, harness: StatusHarness, title: string): Check => ({
  id,
  covers: ["S95"],
  title,
  run: (w, evidence) =>
    statusCore(w, evidence, id, harness, async (core) => {
      const { env, model } = core
      const agent = await started[harness](w, core)
      const at = { cwd: w.repository, env, timeoutMs: 60_000 }
      const given = path.join(w.root, "given.json")
      const known: Record<string, Schema.Json> = {}

      const keep = async (name: string, value: Schema.Json) => {
        known[name] = value
        await w.writeEvidence(path.join(evidence, `${id}-files.json`), JSON.stringify(known, null, 2))
      }

      const send = async (input: Schema.JsonObject) => {
        await fs.writeFile(given, JSON.stringify(input))
        await w.ok(["api", "session.send", "--session-id", agent, "--data", "@" + given], at)
      }

      const page = (id = agent) =>
        w.json<typeof Transcript.Page.Encoded>(["api", "experimental.session.transcript", "--session-id", id], at)

      const takeBack = (messageId: number) =>
        w.json<typeof Session.TakenBack.Encoded>(
          ["api", "experimental.session.takeBack", "--session-id", agent, "--message-id", String(messageId)],
          at,
        )

      const picture = photo(1_500)
      const notes = Buffer.from("NOTES-OF-THE-PERSON")
      const files = { photo: picture.toString("base64"), notes: notes.toString("base64") }
      const { directory } = (await w.json<typeof Session.Result.Encoded>(["result", agent], at)).session

      await until("the agent at work", () => model.waiting.length > 0, 60_000)
      await send({
        text: "SEND-ME-NOW",
        files: [
          { name: "photo.png", content: files.photo },
          { name: "notes.txt", content: files.notes },
        ],
      })
      await send({ text: "TAKE-ME-BACK", files: [{ name: "notes.txt", content: files.notes }] })

      const { waiting = [] } = await page()
      await keep("waiting", waiting)
      expect(
        waiting.map((message) => `${message.text} ${message.delivery} ${namesOf(message)}`).join("; ") ===
          "SEND-ME-NOW queue photo.png,notes.txt; TAKE-ME-BACK queue notes.txt",
        `what waits: ${JSON.stringify(waiting)}`,
      )

      const back = await takeBack(waiting[1]!.messageId)
      expect(back.text === "TAKE-ME-BACK" && back.files[0]?.content === files.notes, "the message came back whole")

      const now = await takeBack(waiting[0]!.messageId)
      expect(now.files[0]?.content === files.photo, "the photo came back whole")
      await send({ ...now, delivery: "steer" })

      await fs.writeFile(path.join(directory, "own.txt"), "OWN-FILE")
      await until(
        "the message sent now at the model",
        async () => {
          if (model.waiting.length === 0) return false

          if (model.requests.at(-1)!.includes("SEND-ME-NOW")) return true
          await model.next(reading[harness](path.join(directory, "own.txt")))

          return false
        },
        60_000,
      )

      const told = (name: string) =>
        new RegExp(`/[^"\\\\\\s]+/files/\\d+/${name}`).exec(model.requests.at(-1)!)?.[0] ?? ""

      const paths = { photo: told("photo\\.png"), notes: told("notes\\.txt") }
      await keep("paths", { ...paths, bytes: picture.length })
      expect(picture.equals(await fs.readFile(paths.photo)), "the photo is where the agent was told")

      const asked = model.requests.length
      await model.next(reading[harness](paths.notes))
      await until("the notes read", () => model.requests.length > asked && model.waiting.length > 0, 60_000)
      expect(model.requests.at(-1)!.includes("NOTES-OF-THE-PERSON"), "the model got the text file")
      await model.next(reading[harness](paths.photo))
      await until("the photo read", () => model.requests.length > asked + 1 && model.waiting.length > 0, 60_000)
      expect(/"type": ?"image(_url)?"/.test(model.requests.at(-1)!), "the model got the picture")
      await model.next("READ-THEM")

      const conversation = async (words: string, id = agent) => {
        const { messages, waiting: left } = await page(id)

        return {
          left,
          message: messages.flatMap(({ metadata }) => metadata.delivered ?? []).find(({ text }) => text === words),
        }
      }

      const inConversation = async (words: string, id = agent) => {
        await until(
          `${words} in the conversation`,
          async () => (await conversation(words, id)).message !== undefined,
          60_000,
        )

        return conversation(words, id)
      }

      const { message, left } = await inConversation("SEND-ME-NOW")
      await keep("delivered", { message: message ?? null, left: left ?? [] })
      expect(namesOf(message) === "photo.png,notes.txt" && left?.length === 0, "the conversation names the files")

      const { ref } = message!.files![0]!.providerMetadata.vibest

      const { part: opened } = await w.json<typeof Transcript.PartContent.Encoded>(
        ["api", "experimental.session.transcript", "--session-id", agent, "--part", ref],
        at,
      )

      expect(
        opened.type === "file" && opened.url === "data:image/png;base64," + files.photo,
        "the conversation opens the photo",
      )
      expect(!model.requests.some((request) => request.includes("TAKE-ME-BACK")), "what was taken back is not read")

      while (model.waiting.length > 0) await model.next("NOTHING-MORE")

      await fs.writeFile(
        given,
        JSON.stringify({
          harness,
          runtime: "hc",
          focus: false,
          title: "Login page",
          prompt: "BEGIN-WITH-A-PHOTO",
          files: [{ name: "photo.png", content: files.photo }],
        }),
      )

      const { sessionId } = await w.json<typeof Entry.Launched.Encoded>(
        ["api", "session.launch", "--data", "@" + given],
        at,
      )

      const begun = (request: string | undefined) => request?.includes("BEGIN-WITH-A-PHOTO") === true
      await until("the agent started with a photo", () => begun(model.requests.at(-1)), 60_000)
      const before = model.requests.length
      await model.next(reading[harness](told("photo\\.png")))
      await until("its photo read", () => model.requests.length > before && begun(model.requests.at(-1)), 60_000)
      expect(/"type": ?"image(_url)?"/.test(model.requests.at(-1)!), "the first task came with its picture")
      await model.next("SAW-IT")

      const { session } = await w.json<typeof Session.Result.Encoded>(["result", sessionId], at)
      const first = await inConversation("BEGIN-WITH-A-PHOTO", sessionId)
      await keep("launched", { title: session.title, first: first.message ?? null })
      expect(session.title === "Login page", "the new session has the name it was given: " + session.title)
      expect(namesOf(first.message) === "photo.png", "its conversation names the photo")
    }),
})

const grokModel = () => {
  const asked: Array<{ readonly text: string; readonly answer: (words: string) => void }> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      if (req.method !== "POST") return new Response(null, { status: 404 })
      const body = (await req.json()) as { messages?: Array<Message>; tools?: Array<Schema.JsonObject> }

      if ((body.tools?.length ?? 0) < 2) return new Response(reply("ok"), { headers: sseHeaders })
      const words = await new Promise<string>((answer) => asked.push({ text: text(body.messages?.at(-1)), answer }))

      return new Response(reply(words), { headers: sseHeaders })
    },
  })

  const works = (on: string) => until(`Grok at work on ${on}`, () => asked.at(-1)?.text.includes(on) === true, 60_000)

  return {
    config: `[models]
default = "local"
[model.local]
model = "local"
name = "Local"
base_url = "http://127.0.0.1:${server.port}/v1"
api_key = "none"
api_backend = "chat_completions"
`,
    works,
    answers: async (on: string) => {
      await works(on)
      asked.at(-1)!.answer(`ANSWER-TO-${on}`)
    },
    stop: () => server.stop(true),
  }
}

const grokSent: Check = {
  id: "S95-grok",
  covers: ["S95"],
  title:
    "a real Grok Build (fake model) works longer than vibest waits for a start, twice: what was sent stands in its conversation and waits no more, a message sent now stops it and is answered, and the messages after that arrive too",
  run: async (w, evidence) => {
    needs("hc", "grok", "pi")
    const model = grokModel()
    const home = path.join(w.root, "grok-home")
    await fs.mkdir(home, { recursive: true })
    await fs.writeFile(path.join(home, "config.toml"), model.config)
    const repo = await project(w, "grok-sending")
    await w.stopServer()
    const core = await isolatedCore(w, w.config.pi, "groksend")
    w.ownRuntimes.add("hc")
    const seen: Array<Schema.Json> = []

    try {
      await w.entry({
        cwd: repo,
        runtime: "hc",
        extra: ["--runtime", "hc"],
        hc: { run: core.hc },
        name: "groksend-entry",
      })

      const id = await runId(
        w,
        {
          harness: "grok",
          flags: ["--runtime", "hc", "--env", `GROK_HOME=${home}`, "--env", "GROK_DISABLE_AUTOUPDATER=1"],
          prompt: "BEGIN-HERE",
        },
        { cwd: repo, timeoutMs: 120_000 },
      )

      const at = { cwd: repo, env: {} }

      const send = (words: string, delivery: "queue" | "steer") =>
        w.ok(["api", "session.send", "--session-id", id, "--text", words, "--delivery", delivery], at)

      const waits = async () => {
        const page = await w.json<typeof Transcript.Page.Encoded>(
          ["api", "experimental.session.transcript", "--session-id", id],
          at,
        )

        const waiting = page.waiting ?? []
        seen.push({ at: Date.now(), waiting, screen: await core.screens() })

        return waiting
      }

      const settled = async (words: string) => {
        await model.answers(words)
        await until(`nothing waits after ${words}`, async () => (await waits()).length === 0, 30_000)
      }

      await settled("BEGIN-HERE")

      for (const round of ["ONE", "TWO"]) {
        await send(`WORK-LONG-${round}`, "queue")
        await model.works(`WORK-LONG-${round}`)
        await Bun.sleep(12_000)
        await send(`AND-THIS-${round}`, "queue")
        const [next] = (await waits()).filter(({ delivery }) => delivery !== undefined)

        const { text: back } = await w.json<typeof Session.TakenBack.Encoded>(
          ["api", "experimental.session.takeBack", "--session-id", id, "--message-id", String(next?.messageId)],
          at,
        )

        await send(back, "steer")
        await settled(`AND-THIS-${round}`)
      }

      await send("ONE-MORE", "queue")
      await settled("ONE-MORE")

      const missed = row<{ n: number }>(
        w,
        "SELECT count(*) AS n FROM execution WHERE session_id = ? AND started_at IS NULL AND typed IS NULL",
        id,
      )

      expect(missed?.n === 0, `${missed?.n} messages Grok took were not recorded as taken`)
    } finally {
      await w.writeEvidence(path.join(evidence, "S95-grok-waiting.json"), JSON.stringify(seen, null, 2))
      await w.writeEvidence(
        path.join(evidence, "S95-grok-vibestd.log"),
        await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(String),
      )
      await w.stopServer()
      await core.stop()
      model.stop()
    }
  },
}

const requestOf = (body: string | undefined) =>
  JSON.parse(body ?? "{}") as {
    readonly model?: string
    readonly reasoning_effort?: string
    readonly output_config?: { readonly effort?: string }
  }

const controlled = (w: World, { env, model }: StatusCore, agent: string, file: string) => {
  const at = { cwd: w.repository, env }
  const chat = sessionChat(w, agent, at)

  return {
    at,
    chat,
    record: chat.recorder(file),
    works: async (text: string) => {
      await w.ok(["send", agent, "--", text], at)
      await until("the agent at work", () => model.waiting.length > 0, 60_000)

      return requestOf(model.requests.at(-1))
    },
  }
}

const claudeControls: Check = {
  id: "S98",
  title:
    "a real Claude (fake model) reports its model, how full its context is and its commands; a new effort and a new model given through the api are what it goes on with, and Claude keeps the model as the person's default; a model the person's own hook refuses fails with that reason; a command given while Claude works runs after the turn",
  run: (w, evidence) =>
    statusCore(w, evidence, "S98", "claude", async (core) => {
      const { model } = core
      const settings = path.join(w.config.claude, "settings.json")
      const kept = async () => JSON.parse(await fs.readFile(settings, "utf8")) as Schema.JsonObject

      const refusal = {
        type: "command",
        command: `grep -q '"requested_model": *"sonnet"' || exit 0; echo 'not on this machine' >&2; exit 2`,
      }

      await fs.writeFile(
        settings,
        JSON.stringify({ ...(await kept()), hooks: { PreModelSwitch: [{ hooks: [refusal] }] } }),
      )
      await fs.mkdir(path.join(w.config.claude, "commands"), { recursive: true })
      await fs.writeFile(path.join(w.config.claude, "commands/again.md"), "Say it again.")

      const claude = await started.claude(w, core)
      const { at, chat, record, works } = controlled(w, core, claude, path.join(evidence, "S98-changes.json"))
      await model.next("ready")

      const first = await chat.until(
        "what Claude runs with",
        (known) => known.model !== null && known.context !== null && known.commands.length > 0,
      )

      const listed = await w.json<{ data: ReadonlyArray<{ modelId: string }> }>(
        ["api", "harness.models", "--harness", "claude"],
        at,
      )

      await w.writeEvidence(path.join(evidence, "S98-chat.json"), JSON.stringify({ first, listed }, null, 2))
      expect(first.changes === "default", `a change reaches: ${first.changes}`)
      expect(
        first.commands.some(({ name }) => name === "again") && first.terminalCommands.includes("model"),
        "the chat offers the person's command and leaves /model to its menu",
      )

      const pick = (name: string) =>
        chat.outcome({
          type: "model",
          provider: null,
          model: listed.data.find(({ modelId }) => modelId.includes(name))?.modelId ?? name,
        })

      const effort = await record("effort", chat.outcome({ type: "effort", effort: "low" }))
      await chat.until("the new effort", (now) => now.effort === "low")
      const calmer = await works("Go on with less effort.")
      await model.next("with less effort")

      const haiku = await record("haiku", pick("haiku"))
      await chat.until("the new model", (now) => now.model?.model.includes("haiku") === true)
      const sonnet = await record("sonnet", pick("sonnet"))
      const after = await chat.until("the model Claude stays on", (now) => now.model !== null)
      const saved = await record("saved", kept())
      const asked = await works("Go on.")

      const command = await record(
        "command",
        chat.afterTurn({ type: "command", name: "again", args: "" }, () => model.next("on the new model")),
      )

      await model.next("the command ran")
      await record("asked", Promise.resolve({ calmer: { ...calmer.output_config }, model: asked.model ?? null }))
      expect(effort?.status === "done" && haiku?.status === "done", "the changes are done")
      expect(calmer.output_config?.effort === "low", `the effort asked for: ${JSON.stringify(calmer.output_config)}`)
      expect(
        sonnet?.status === "failed" && sonnet.text?.includes("not on this machine") === true,
        `the refused model: ${JSON.stringify(sonnet)}`,
      )
      expect(after.model?.model.includes("haiku") === true, `Claude left its model: ${JSON.stringify(after.model)}`)
      expect(JSON.stringify(saved.model).includes("haiku"), "Claude did not keep the model as the default")
      expect(asked.model?.includes("haiku") === true, `the next turn: ${asked.model}`)
      expect(command?.status === "done", `the command after the turn: ${JSON.stringify(command)}`)
    }),
}

const startScreen = async ({ hc, terminal }: StatusCore, left: RegExp) => {
  await hc("send", terminal(), "/new")
  await until(
    "the start screen after /new",
    async () => {
      if (!left.test(await hc("read", terminal()))) return true
      await hc("keys", terminal(), "enter")
      await Bun.sleep(1_000)

      return false
    },
    30_000,
  )
  await Bun.sleep(1_000)
}

const afterNew = async (core: StatusCore, { chat, record, works }: ReturnType<typeof controlled>) => {
  const { model } = core
  await startScreen(core, /Go on|on the new model/)
  const back = await record("after /new", chat.outcome({ type: "model", provider: "fake", model: "m" }))
  await chat.until("the model of the new conversation", (known) => known.model?.model === "m")
  const asked = await works("A fresh start.")
  const request = model.requests.at(-1) ?? ""
  await model.next("a new conversation")
  expect(back?.status === "done", `a change after /new: ${JSON.stringify(back)}`)
  expect(
    asked.model === "m" && request.includes("A fresh start.") && !request.includes("Go on."),
    `the turn after /new: ${request.slice(0, 2_000)}`,
  )
}

const whileAnotherAnswers = async (
  w: World,
  agent: string,
  core: StatusCore,
  { at, chat, record, works }: ReturnType<typeof controlled>,
) => {
  const { model } = core
  const answering = await works("Keep at it.")
  await startScreen(core, /Keep at it/)
  const chosen = await record("while another answers", chat.outcome({ type: "model", provider: "fake", model: "m2" }))
  await chat.until("the model of the conversation on the screen", (known) => known.model?.model === "m2")
  await w.ok(["send", agent, "--", "Somewhere else."], at)
  await model.next("kept at it")
  await until("the message in the new conversation", () => model.requests.at(-1)!.includes("Somewhere else."), 60_000)
  const request = model.requests.at(-1)!
  await model.next("somewhere else")

  const ended = row<{ outcome: string }>(
    w,
    "SELECT outcome FROM execution WHERE session_id = ? AND reply = ?",
    agent,
    "kept at it",
  )

  expect(answering.model === "m" && chosen?.status === "done", `the choice: ${JSON.stringify(chosen)}`)
  expect(ended?.outcome === "completed", `the turn that was left: ${JSON.stringify(ended)}`)
  expect(
    requestOf(request).model === "m2" && !request.includes("Keep at it."),
    `the turn in the conversation opened meanwhile: ${request.slice(0, 2_000)}`,
  )
}

const otherControls = (harness: "pi" | "opencode", title: string, tooShort: string): Check => ({
  id: `S98-${harness}`,
  covers: ["S98"],
  title,
  run: (w, evidence) =>
    statusCore(w, evidence, `S98-${harness}`, harness, async (core) => {
      const { model } = core
      const agent = await started[harness](w, core)

      const control = controlled(w, core, agent, path.join(evidence, `S98-${harness}-changes.json`))
      const { chat, record, works } = control

      const compact = (args: string) => ({ type: "command", name: "compact", args }) as const
      await model.next("ready")

      const first = await chat.until(
        "what the agent runs with",
        (known) => known.model?.model === "m" && known.efforts.includes("high") && known.commands.length > 1,
      )

      await w.writeEvidence(path.join(evidence, `S98-${harness}-chat.json`), JSON.stringify(first, null, 2))
      expect(first.changes === "session", `a change reaches: ${first.changes}`)

      const refused = await record("refused", chat.outcome(compact(tooShort)))
      const changed = await record("changed", chat.outcome({ type: "model", provider: "fake", model: "m2" }))
      await chat.until("the new model", (known) => known.model?.model === "m2")
      const effort = await record("effort", chat.outcome({ type: "effort", effort: "high" }))
      await chat.until("the new effort", (known) => known.effort === "high")
      const asked = await works("Go on.")

      const command =
        harness === "opencode"
          ? compact("")
          : ({
              type: "command",
              name: first.commands.find(({ name }) => name.startsWith("skill:"))!.name,
              args: "",
            } as const)

      const ran = await record(
        "command",
        chat.afterTurn(command, async () => {
          await model.next("on the new model")

          if (harness === "opencode") await model.next("## Objective\n- Go on")
        }),
      )

      if (harness === "pi") await model.next("the skill is read")
      await record("asked", Promise.resolve({ model: asked.model ?? null, effort: asked.reasoning_effort ?? null }))
      expect(refused?.status === "failed" && refused.text !== null, `what is refused: ${JSON.stringify(refused)}`)
      expect(changed?.status === "done" && effort?.status === "done", "the changes are done")
      expect(
        asked.model === "m2" && asked.reasoning_effort === "high",
        `the next turn: ${asked.model} ${asked.reasoning_effort}`,
      )
      expect(ran?.status === "done", `the command after the turn: ${JSON.stringify(ran)}`)

      if (harness === "opencode") {
        await afterNew(core, control)
        await whileAnotherAnswers(w, agent, core, control)
      }
    }),
})

const FILES =
  "(fake model) gets a photo of several megabytes and a text file of the person while it works: they wait under their names, a message taken back is not read, and the one sent now reaches the model in the same turn with the paths of its files, which the agent reads; the conversation names both files and opens the photo; an agent started with a name and a photo has that name and reads the photo with its first task"

const checks: ReadonlyArray<Check> = [
  sent("S95", "claude", `a real Claude ${FILES}`),
  sent("S95-pi", "pi", `a real Pi ${FILES}`),
  sent("S95-opencode", "opencode", `a real OpenCode ${FILES}`),
  grokSent,
  claudeControls,
  otherControls(
    "pi",
    "a real Pi (fake model) reports its model, its efforts and its commands; compacting a conversation that is too short fails with Pi's reason; a model and an effort given through the api are what it goes on with, and a skill given while Pi works reaches the model after the turn",
    "",
  ),
  otherControls(
    "opencode",
    "a real OpenCode (fake model) reports its model, its efforts and its commands; what OpenCode does not take fails with the reason; a model and an effort given through the api are what it goes on with, and compacting asked for while it works waits for the end of the turn; after /new in its terminal a new model and the next message go to a new conversation, also while the one that was left still answers",
    "the plan",
  ),
]

export default { source: import.meta.filename, checks }
