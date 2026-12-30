import fs from "node:fs/promises"
import path from "node:path"

import { Slot, until } from "../acceptance/src/slot.ts"
import { type Message, reply, sseHeaders, text } from "../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../e2e/src/world/shadow.ts"

type Listed = {
  data: Array<{
    sessionId: string
    state: string
    execution: { outcome: string | null } | null
  }>
}

type ProjectList = {
  data: Array<{
    projectId: string
    directory: string
  }>
}

const STREAM_CHUNKS: ReadonlyArray<string> = [
  "## Tracing the drawing pass\n\n",
  "When a desktop window spans more than eight megabytes on Apple silicon, ",
  "the default partial-damage cutoff skips keeping the previous frame texture. ",
  "Every small update then repaints the full window instead of only the changed region.\n\n",
  "### Key observations\n\n",
  "- A steady terminal stream updates rows at display refresh while in front.\n",
  "- While another program is in front, capping redraws at thirty frames a second cuts compositor and UI work.\n",
  "- A ten-hertz working indicator touches fewer than two hundred logical pixels.\n",
  "- Streaming markdown text reveals new words smoothly at thirty frames a second.\n\n",
  "```rust\n",
  "let window = shell::open(window, started)\n",
  "    .reveal_fps(30.0)\n",
  "    .retain_large_damage(true)\n",
  "    .unfocused_fps(30.0);\n",
  "```\n\n",
  "Measuring both variants in alternating rounds inside a single runner job avoids machine-to-machine drift. ",
]

const chunk = (delta: Record<string, unknown>, finishReason: string | null = null) =>
  `data: ${JSON.stringify({
    id: "x",
    object: "chat.completion.chunk",
    created: 1,
    model: "m",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`

const finishChunk = () =>
  `data: ${JSON.stringify({
    id: "x",
    object: "chat.completion.chunk",
    created: 1,
    model: "m",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  })}\n\ndata: [DONE]\n\n`

const releasers = new Set<() => void>()

const releaseAll = () => {
  for (const fn of [...releasers]) {
    releasers.delete(fn)
    fn()
  }
}

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (req) => {
    const url = new URL(req.url)

    if (url.pathname === "/release") {
      releaseAll()

      return new Response("ok\n")
    }

    const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
    const last = messages.at(-1)
    const says = last?.role === "user" ? text(last) : ""

    if (says.includes("STREAM_CHAT")) {
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          const enc = new TextEncoder()
          let closed = false

          const close = () => {
            if (closed) return
            closed = true
            releasers.delete(close)
            try {
              controller.enqueue(enc.encode(finishChunk()))
              controller.close()
            } catch {
              // already closed
            }
          }

          releasers.add(close)

          void (async () => {
            for (let i = 0; i < 160 && !closed; i++) {
              const piece = STREAM_CHUNKS[i % STREAM_CHUNKS.length]!
              const delta = i === 0 ? { role: "assistant", content: piece } : { content: piece }
              try {
                controller.enqueue(enc.encode(chunk(delta)))
              } catch {
                closed = true
                break
              }
              await Bun.sleep(160)
            }
            close()
          })()
        },
        cancel: () => {
          releaseAll()
        },
      })

      return new Response(stream, { headers: sseHeaders })
    }

    if (says.includes("HOLD_WORKING")) {
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          const enc = new TextEncoder()
          let closed = false

          const close = () => {
            if (closed) return
            closed = true
            releasers.delete(close)
            try {
              controller.enqueue(enc.encode(chunk({ content: "done" })))
              controller.enqueue(enc.encode(finishChunk()))
              controller.close()
            } catch {
              // already closed
            }
          }

          releasers.add(close)
          controller.enqueue(enc.encode(chunk({ role: "assistant" })))
          setTimeout(close, 90_000)
        },
        cancel: () => {
          releaseAll()
        },
      })

      return new Response(stream, { headers: sseHeaders })
    }

    return new Response(reply("ok"), { headers: sseHeaders })
  },
})

const slot = new Slot("draw")
await slot.make()

const keepPath = `skip_global_compinit=1\nexport PATH=${JSON.stringify(slot.env().PATH)}\n`
await fs.writeFile(path.join(slot.home, ".zshenv"), keepPath)
await fs.writeFile(path.join(slot.home, ".zprofile"), keepPath)
await fs.writeFile(path.join(slot.home, ".profile"), keepPath)
await fs.appendFile(path.join(slot.home, ".zshrc"), "PS1='%1~ %# '\n")

const shop = await slot.fixtureRepository("shop", "# shop\nA small web shop.\n")
await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${server.port}/v1` } })
await piTrust(slot.pi, shop)
await slot.start()

await slot.vibest(shop, ["project", "add"])
const projects = await slot.json<ProjectList>(shop, ["project", "ls"])
const shopProject = projects.data.find((p) => p.directory.endsWith("/shop"))
if (!shopProject) throw new Error("shop project missing")

const identity = JSON.parse(await fs.readFile(path.join(slot.vibestHome, "identity.json"), "utf8")) as {
  id: string
}

const opened = await slot.vibest(shop, ["--harness", "pi", "--runtime", "hc", "--detach"], 90_000)
const sessionId = /ses_[0-9A-Za-z]{26}/.exec(opened)?.[0]
if (!sessionId) throw new Error(`no session id in: ${opened}`)

const getSession = async () =>
  (await slot.json<Listed>(shop, ["ls", "--stopped"])).data.find((s) => s.sessionId === sessionId)

await until("lead session open", async () => (await getSession())?.state === "open", 90_000)
await slot.vibest(shop, ["send", sessionId, "--", "Say ok."])
await until("lead session warm reply", async () => (await getSession())?.execution?.outcome === "completed", 45_000)

await fs.mkdir("/tmp/draw", { recursive: true })
await fs.writeFile(
  "/tmp/draw/world.json",
  JSON.stringify(
    {
      env: slot.env(),
      work: slot.work,
      vibestHome: slot.vibestHome,
      hcSocket: slot.hcSocket,
      shopDir: shop,
      projectId: shopProject.projectId,
      environmentId: identity.id,
      sessionId,
      modelPort: server.port,
    },
    null,
    2,
  ),
)

console.log("READY")
setInterval(() => {}, 1e9)
