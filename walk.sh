set -uo pipefail
mkdir -p walk-out
new="$HOME/walk-programs"; mkdir -p "$new"
curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-linux-x86_64.gz | gzip -dc > "$new/grok" && chmod +x "$new/grok" || exit 1
ln -sf "$new/grok" "$HOME/.local/bin/grok"
bash -lc "grok --version"
cat > e2e/src/scenarios/grok-walk.ts <<'SCENARIO'
import fs from "node:fs/promises"
import path from "node:path"

import type { Transcript } from "@vibest/schema/transcript"
import type { Schema } from "effect"

import type { Check } from "../check.ts"
import { type Message, reply, sseHeaders, text } from "../fake-model.ts"
import { expect, needs, row, runId, until } from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"

const grokModel = () => {
  const asked: Array<{ readonly text: string; readonly answer: (words: string) => void }> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      if (req.method !== "POST") return new Response(null, { status: 404 })
      const body = (await req.json()) as { messages?: Array<Message>; tools?: Array<Schema.JsonObject> }

      if (!body.tools?.length) return new Response(reply("ok"), { headers: sseHeaders })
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
  id: "S74-grok",
  covers: ["S74"],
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
        await send(`AND-THIS-${round}`, "steer")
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
      await w.writeEvidence(path.join(evidence, "S74-grok-waiting.json"), JSON.stringify(seen, null, 2))
      await w.writeEvidence(
        path.join(evidence, "S74-grok-vibestd.log"),
        await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(String),
      )
      await w.stopServer()
      await core.stop()
      model.stop()
    }
  },
}


export default { source: import.meta.filename, checks: [grokSent] }
SCENARIO
sed -i 's|^import harness from|import grokWalk from "./scenarios/grok-walk.ts"\nimport harness from|; s|  "terminal-status": area(terminalStatus),|  "terminal-status": area(terminalStatus, grokWalk),|' e2e/src/catalog.ts
git diff e2e/src/catalog.ts
code=0
for n in 1 2 3; do pnpm verify --no-cache --leg curl --jobs 1 S74-grok || code=1; done
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
