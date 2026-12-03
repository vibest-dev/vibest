import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { echoMcpServer } from "../fixtures/echo-mcp.ts"
import { binary, expect } from "../world.ts"
import { catalogServer, decisionServer, FAKE_KEY, localProvider, saveKey, start, writeConfig } from "./providers.ts"

const VALUE = "vbe-secret-value-0123456789"

const QUOTED = 'vbe-"quoted"-secret-0123456789'

const holdsQuoted = (text: string) =>
  [QUOTED, JSON.stringify(QUOTED).slice(1, -1), 'quoted\\\\"-secret'].some((form) => text.includes(form))

const refusal = (command: string, run: string) =>
  `Forbidden: ${command} is for the user, and agents never handle secret values.\nTell the user to run this in a terminal of their own:\n  ${run}`

const checks: ReadonlyArray<Check> = [
  {
    id: "SEC1",
    title: "key logins and vibest secret set land in one encrypted secrets.enc; no other credential file exists",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, catalog.url)
        await saveKey(w, "local")
        await w.ok(["secret", "set", "stripe-key", "--description", "Stripe test key"], { stdin: `${VALUE}\n` })

        const file = path.join(w.vibestHome, "secrets.enc")
        const stat = await fs.stat(file)
        expect((stat.mode & 0o777) === 0o600, `secrets.enc mode ${(stat.mode & 0o777).toString(8)}`)
        const sealed = await fs.readFile(file, "utf8")
        expect(!sealed.includes(VALUE) && !sealed.includes(FAKE_KEY), "secrets.enc holds no value in plain text")

        const others = (await fs.readdir(w.vibestHome)).filter(
          (name) => name.endsWith(".enc") || name.includes("credential") || name.includes("vault"),
        )

        expect(others.join(",") === "secrets.enc", `credential files in the vibest home: ${others.join(", ")}`)
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "SEC2",
    title:
      "the user stores and reveals secrets and integration keys, also piped; an agent session is refused every sensitive command and lists names without values",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, catalog.url)
        await saveKey(w, "local")

        const typed = await w.tty(["secret", "set", "stripe-key"], `${VALUE}\n`)
        expect(
          typed.code === 0 && !typed.stdout.includes(VALUE),
          `secret set in a terminal echoes nothing: ${typed.stdout}`,
        )

        const revealed = await w.ok(["secret", "get", "stripe-key", "--reveal"])
        expect(revealed.trim() === VALUE, `piped reveal: ${revealed}`)
        const key = await w.ok(["secret", "get", "auth/local", "--reveal"])
        expect(key.trim() === FAKE_KEY, `auth/local reveal: ${key}`)

        const listed = await w.ok(["secret", "list"])

        expect(/^stripe-key\s*$/m.test(listed) && /^auth\/local\s+Local judge$/m.test(listed), `secret list: ${listed}`)

        const has = await w.vibest(["secret", "has", "stripe-key", "missing-one"])
        expect(has.code !== 0 && has.stdout.includes("missing-one false"), `secret has: ${has.stdout}`)

        await w.entry()

        const asAgent = [
          [["secret", "set", "other"], refusal("vibest secret set", "vibest secret set other")],
          [
            ["secret", "get", "stripe-key", "--reveal"],
            refusal("vibest secret get --reveal", "vibest secret get stripe-key --reveal"),
          ],
          [["secret", "rm", "stripe-key"], refusal("vibest secret rm", "vibest secret rm stripe-key")],
          [["auth", "login", "local"], refusal("vibest auth login", "vibest auth login local")],
          [["auth", "logout", "local"], refusal("vibest auth logout", "vibest auth logout local")],
        ] as const

        for (const [args, text] of asAgent) {
          const r = await w.viaEntry(args)
          expect(r.code !== 0 && r.stdout.includes(text), `vibest ${args.join(" ")} from an agent: ${r.stdout}`)
        }

        const agentList = await w.viaEntry(["secret", "list", "--format", "json"])
        const agentHas = await w.viaEntry(["secret", "has", "stripe-key", "auth/local"])
        const agentAuth = await w.viaEntry(["auth", "list"])
        const agentGet = await w.viaEntry(["secret", "get", "stripe-key"])

        expect(
          agentList.code === 0 && agentList.stdout.includes('"stripe-key"') && agentHas.code === 0,
          `secret list and has from an agent: ${agentList.stdout} ${agentHas.stdout}`,
        )

        expect(agentAuth.code === 0 && agentGet.code === 0, `auth list and get from an agent: ${agentAuth.stdout}`)

        for (const shown of [agentList, agentHas, agentAuth, agentGet])
          expect(
            !shown.stdout.includes(VALUE) && !shown.stdout.includes(FAKE_KEY),
            `an agent saw a value: ${shown.stdout}`,
          )
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "SEC3",
    title:
      "an agent writes a file through placeholders: the file holds the values, secret read shows placeholders, the agent sees no value, a missing name asks the user",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, catalog.url)
        await saveKey(w, "local")
        await w.ok(["secret", "set", "stripe-key"], { stdin: `${VALUE}\n` })
        await w.entry()

        const content = "STRIPE=<vibest-secret:stripe-key>\nJUDGE=<vibest-secret:auth/local>\nPORT=3000\n"
        const wrote = await w.viaEntry(["secret", "write", ".env", "--content", content])
        expect(
          wrote.code === 0 && wrote.stdout.includes("Wrote .env (2 secrets restored)"),
          `agent write: ${wrote.stdout}`,
        )

        const env = path.join(w.repository, ".env")
        const written = await fs.readFile(env, "utf8")
        expect(written === `STRIPE=${VALUE}\nJUDGE=${FAKE_KEY}\nPORT=3000\n`, `.env on disk: ${written}`)

        const read = await w.viaEntry(["secret", "read", ".env"])

        expect(
          read.code === 0 &&
            read.stdout.includes("1\tSTRIPE=<vibest-secret:stripe-key>") &&
            read.stdout.includes("2\tJUDGE=<vibest-secret:auth/local>") &&
            read.stdout.includes("3\tPORT=3000"),
          `agent read: ${read.stdout}`,
        )

        const missing = await w.viaEntry(["secret", "write", ".env", "--content", "X=<vibest-secret:absent-key>\n"])

        expect(
          missing.code !== 0 &&
            missing.stdout.includes("Ask the user to run in a terminal of their own: vibest secret set absent-key"),
          `missing name: ${missing.stdout}`,
        )

        expect((await fs.readFile(env, "utf8")) === written, "a failed write leaves the file alone")

        for (const seen of [wrote, read, missing])
          expect(
            !seen.stdout.includes(VALUE) && !seen.stdout.includes(FAKE_KEY),
            `the agent saw a value: ${seen.stdout}`,
          )
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "SEC4",
    title: "an unvaulted secret-like value reads as UNVAULTED and survives writing back what was read",
    run: async (w) => {
      await w.freshServer()
      const unvaulted = "sk-unvaulted-AbCdEfGhIjKlMnOpQrStUvWx"
      const file = path.join(w.repository, "config.env")
      const original = `OPENAI_API_KEY=${unvaulted}\nURL=https://example.com/a/b\nPORT=3000\n`
      await fs.writeFile(file, original)

      const read = await w.ok(["secret", "read", "config.env"])
      expect(/1\tOPENAI_API_KEY=<vibest-secret:UNVAULTED:sha256:[a-f0-9]{8}>/.test(read), `read: ${read}`)
      expect(!read.includes(unvaulted) && read.includes("2\tURL=https://example.com/a/b"), `read: ${read}`)

      const back = `${read
        .trimEnd()
        .split("\n")
        .map((line) => line.replace(/^\s*\d+\t/, ""))
        .join("\n")}\n`

      await w.ok(["secret", "write", "config.env"], { stdin: back })
      expect((await fs.readFile(file, "utf8")) === original, "the file round-trips through read and write")
    },
  },
  {
    id: "SEC5",
    title:
      "an MCP server header written as a placeholder receives the stored value, and vibestd's listing shows only the placeholder",
    run: async (w) => {
      const echo = echoMcpServer()

      try {
        await fs.writeFile(
          path.join(w.vibestHome, "mcp.json"),
          JSON.stringify({
            mcpServers: {
              echo: {
                type: "remote",
                url: echo.url,
                headers: { "x-api-key": "<vibest-secret:echo-token>" },
                oauth: false,
                protocol: "legacy",
              },
            },
          }),
        )

        await w.freshServer()
        await w.ok(["secret", "set", "echo-token"], { stdin: `${VALUE}\n` })
        await w.ok(["mcp", "call", "echo", "echo", "{}"])

        expect(
          echo.seen.some((headers) => headers["x-api-key"] === VALUE),
          `the server received the value: ${JSON.stringify(echo.seen.map((headers) => headers["x-api-key"]))}`,
        )

        const listed = await w.ok(["mcp", "ls"])
        expect(!listed.includes(VALUE), `mcp ls shows the value: ${listed}`)
      } finally {
        echo.stop()
      }
    },
  },
  {
    id: "SEC6",
    title:
      "what vibestd returns to an agent, vibestd.log and a message the user sends hold the placeholder, never the stored value",
    run: async (w) => {
      const echo = echoMcpServer()

      try {
        await fs.writeFile(
          path.join(w.vibestHome, "mcp.json"),
          JSON.stringify({
            mcpServers: {
              echo: {
                type: "remote",
                url: echo.url,
                headers: { "x-api-key": "<vibest-secret:echo-token>" },
                oauth: false,
                protocol: "legacy",
              },
            },
          }),
        )

        await w.entry()
        await w.ok(["secret", "set", "echo-token"], { stdin: `${QUOTED}\n` })

        const placeholder = "<vibest-secret:echo-token>"
        const called = await w.okViaEntry(["mcp", "call", "echo", "echo", "{}"])
        const ran = await w.okViaEntry(["mcp", "exec", "return await tools.echo.echo({})"])

        for (const out of [called, ran])
          expect(!holdsQuoted(out) && out.includes(placeholder), `an agent's MCP result: ${out}`)

        const failed = await w.viaEntry(["mcp", "call", "echo", "fail", "{}"])
        expect(
          failed.code !== 0 && !holdsQuoted(failed.stdout) && failed.stdout.includes(placeholder),
          `an agent's MCP error: ${failed.stdout}`,
        )

        const entry = await w.entryOf(w.repository)
        await w.ok(["send", entry!, "--", `deploy with ${QUOTED}`])

        const stored = await Promise.all(
          ["vibest.db", "vibest.db-wal", "vibestd.log"].map((name) =>
            fs.readFile(path.join(w.vibestHome, name), "utf8").catch(() => ""),
          ),
        )

        expect(!stored.some(holdsQuoted), "the catalog or vibestd.log holds the value")
        expect(
          stored.some((text) => text.includes(`deploy with ${placeholder}`)),
          "the user's message is recorded with the placeholder",
        )
      } finally {
        echo.stop()
      }
    },
  },
  {
    id: "SEC8",
    title:
      "while vibestd cannot open the saved secrets it still runs, every secret command fails naming the file and the way back, and the secrets return with the key",
    run: async (w) => {
      await w.ok(["server", "start"])
      await w.ok(["secret", "set", "deploy-token"], { stdin: `${VALUE}\n` })
      const keyFile = path.join(w.vibestHome, "secrets.key")
      const key = await fs.readFile(keyFile, "utf8")
      await w.stopServer()
      await fs.writeFile(keyFile, `${Buffer.alloc(32, 7).toString("base64")}\n`, { mode: 0o600 })
      await w.ok(["server", "start"])

      for (const args of [
        ["secret", "list"],
        ["secret", "has", "deploy-token"],
        ["auth", "list"],
      ]) {
        const refused = await w.vibest(args)
        const said = refused.stderr + refused.stdout
        expect(
          refused.code !== 0 &&
            said.includes("Saved secrets are unavailable") &&
            said.includes("secrets.enc and sign in again"),
          `vibest ${args.join(" ")}: ${said}`,
        )
      }

      await w.ok(["mcp", "ls"])
      await fs.writeFile(keyFile, key, { mode: 0o600 })
      await w.ok(["secret", "has", "deploy-token"])
    },
  },
  {
    id: "SEC7",
    title: "with VIBEST_SECRETS_KEY set for vibestd, neither an agent session nor an MCP stdio server sees the key",
    run: async (w) => {
      const key = Buffer.alloc(32, 7).toString("base64")
      const seen = path.join(w.root, "stdio-key.txt")
      const server = path.join(w.root, "stdio-env.mjs")

      await fs.writeFile(
        server,
        `import fs from "node:fs"
import readline from "node:readline"
fs.writeFileSync(${JSON.stringify(seen)}, process.env.VIBEST_SECRETS_KEY ?? "")
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n")
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "initialize")
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "env", version: "1.0.0" } } })
  else if (msg.method === "tools/list") send({ jsonrpc: "2.0", id: msg.id, result: { tools: [] } })
})
`,
      )

      await fs.writeFile(
        path.join(w.vibestHome, "mcp.json"),
        JSON.stringify({
          mcpServers: { env: { type: "local", command: [process.execPath, server], protocol: "legacy" } },
        }),
      )

      await w.entry({ processEnv: { VIBEST_SECRETS_KEY: key } })
      await w.ok(["secret", "set", "sealed-with-env"], { stdin: `${VALUE}\n` })
      await w.ok(["mcp", "ls", "env"])

      const sessionSeen = path.join(w.root, "session-key.txt")
      const probe = path.join(w.root, "vibest-probe")

      await fs.writeFile(
        probe,
        `#!/bin/sh\n[ -n "$VIBEST_SESSION_ID" ] && printenv VIBEST_SECRETS_KEY > '${sessionSeen}'\nexec '${binary}' "$@"\n`,
        { mode: 0o755 },
      )
      await w.okViaEntry(["secret", "list"], { bin: probe })
      const sessionEnv = await fs.readFile(sessionSeen, "utf8")
      const stdioEnv = await fs.readFile(seen, "utf8")

      expect(!sessionEnv.includes(key), `the session's env holds the key: ${sessionEnv}`)
      expect(!stdioEnv.includes(key), "the MCP stdio server's env holds the key")
    },
  },
]

export default checks
