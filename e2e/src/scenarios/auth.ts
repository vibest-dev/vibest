import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { oauthMcpServer } from "../fixtures/oauth-mcp.ts"
import { binary, expect, type World } from "../world.ts"
import {
  catalogServer,
  connectionsOf,
  decisionServer,
  FAKE_KEY,
  type Integration,
  integrations,
  localProvider,
  start,
  writeConfig,
} from "./providers.ts"

const startLogin = (w: World, target: string) => {
  const login = Bun.spawn([binary, "auth", "login", target], {
    cwd: w.repository,
    env: w.env(),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })

  const out = { text: "" }

  const reading = (async () => {
    const decoder = new TextDecoder()

    for await (const chunk of login.stdout) out.text += decoder.decode(chunk)
  })()

  const url = async () => {
    const until = Date.now() + 30_000

    while (Date.now() < until) {
      const found = /Go to: (\S+)/.exec(out.text)?.[1]

      if (found !== undefined) return found
      await Bun.sleep(100)
    }

    throw new Error(`auth login printed no URL: ${out.text}`)
  }

  const done = async () => {
    const code = await login.exited
    await reading

    return { code, stdout: out.text, stderr: await new Response(login.stderr).text() }
  }

  const paste = (line: string) => {
    login.stdin.write(`${line}\n`)
    void login.stdin.flush()
  }

  return { url, done, paste }
}

const redirectOf = async (url: string) => {
  const response = await fetch(url, { redirect: "manual" })
  const location = response.headers.get("location")
  expect(location !== null, `the authorization server redirects back: ${response.status}`)

  return location!
}

const mcpCall = (w: World) =>
  w.vibest(["api", "mcp.call", "--server", "linear", "--tool", "whoami", "--data", '{"arguments":{}}'])

const checks: ReadonlyArray<Check> = [
  {
    id: "AUTH1",
    title: "vibest api integration.list shows every integration with its methods and connections, and no value",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, catalog.url)

        const before = await integrations(w)
        expect(
          connectionsOf(before, "Local judge") === "" && connectionsOf(before, "TypeSafe") === "",
          `integration.list before any login: ${JSON.stringify(before)}`,
        )

        const login = await w.tty(["auth", "login", "local"], `${FAKE_KEY}\n`)
        expect(login.code === 0, `auth login local: ${login.stdout}`)

        const jsonText = await w.ok(["api", "integration.list"])
        const after = (JSON.parse(jsonText) as { data: ReadonlyArray<Integration> }).data
        expect(
          connectionsOf(after, "Local judge") === "Local judge" && connectionsOf(after, "TypeSafe") === "",
          `integration.list after login: ${jsonText}`,
        )

        const typesafe = after.find((i) => i.id === "typesafe-ai")

        expect(
          typesafe?.methods.map((m) => m.type).join(",") === "key,env",
          `typesafe in integration.list: ${jsonText}`,
        )

        expect(!jsonText.includes(FAKE_KEY), "integration.list carries no key")
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "AUTH2",
    title:
      "vibest auth login saves a key unechoed and encrypted; switch and logout behave as OpenCode; no listing shows a key",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await start(w, catalog.url)
        const refused = await w.vibest(["auth", "login", "typesafe-ai"])

        expect(
          refused.code !== 0 && refused.stderr.includes("API key input requires an interactive terminal"),
          `login without a terminal: ${refused.stderr}`,
        )

        const agent = await w.vibest(["auth", "login", "typesafe-ai"], { env: { VIBEST_SESSION_ID: "ses_agent" } })

        expect(
          agent.code !== 0 &&
            agent.stderr.trim() ===
              "Forbidden: vibest auth login is for the user, and agents never handle secret values.\nTell the user to run this in a terminal of their own:\n  vibest auth login typesafe-ai",
          `login from an agent: ${agent.stderr}`,
        )

        const login = await w.tty(["auth", "login", "typesafe-ai"], `${FAKE_KEY}\n`)
        expect(login.code === 0 && login.stdout.includes("Connected to TypeSafe"), `auth login: ${login.stdout}`)
        expect(!login.stdout.includes(FAKE_KEY), "the typed key is not echoed")

        const sealed = path.join(w.vibestHome, "secrets.enc")
        const stat = await fs.stat(sealed)
        expect((stat.mode & 0o777) === 0o600, `secrets.enc mode ${(stat.mode & 0o777).toString(8)}`)
        expect(!(await fs.readFile(sealed, "utf8")).includes(FAKE_KEY), "secrets.enc holds no plaintext key")

        const listed = await integrations(w)
        expect(connectionsOf(listed, "TypeSafe") === "TypeSafe", `integration.list: ${JSON.stringify(listed)}`)

        const second = await w.tty(["auth", "login", "typesafe-ai"], `${FAKE_KEY}\n`)
        expect(second.code === 0, `second auth login: ${second.stdout}`)
        const switched = await w.ok(["auth", "switch", "typesafe-ai", "TypeSafe"])
        expect(switched.includes("Switched account for TypeSafe"), `switch: ${switched}`)

        const jsonText = await w.ok(["api", "integration.list"])
        const json = (JSON.parse(jsonText) as { data: ReadonlyArray<Integration> }).data
        expect(connectionsOf(json, "TypeSafe")?.startsWith("TypeSafe,") === true, `active first: ${jsonText}`)

        const credentials = await w.ok(["api", "credential.list"])

        for (const [where, text] of [
          ["integration.list", jsonText],
          ["credential.list", credentials],
        ] as const)
          expect(!text.includes(FAKE_KEY) && !text.includes('"value"'), `${where} carries no key: ${text}`)

        const exported = await w.vibest(["auth", "export"])
        expect(exported.code !== 0 && !exported.stdout.includes(FAKE_KEY), `auth export is gone: ${exported.stdout}`)

        const ambiguous = await w.vibest(["auth", "logout", "typesafe-ai"])
        expect(ambiguous.code !== 0, "logout without a credential needs a terminal")
        const out = await w.ok(["auth", "logout", "typesafe-ai", "TypeSafe 2"])
        expect(out.includes("Removed account from TypeSafe"), `logout: ${out}`)
        const left = await integrations(w)
        expect(connectionsOf(left, "TypeSafe") === "TypeSafe", `after logout: ${JSON.stringify(left)}`)
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "AUTH3",
    covers: ["MCP4", "MCP5"],
    title:
      "vibest auth login signs in to a remote MCP server through the loopback or a pasted redirect; a rejected refresh asks for sign-in again",
    run: async (w) => {
      const fake = oauthMcpServer()

      try {
        await fs.writeFile(
          path.join(w.vibestHome, "mcp.json"),
          JSON.stringify({ mcpServers: { linear: { type: "remote", url: fake.url, protocol: "legacy" } } }),
        )

        await w.freshServer()
        const before = await integrations(w)
        expect(
          connectionsOf(before, "linear") === "" &&
            /^mcp_[0-9a-f]{16}$/.test(before.find((i) => i.name === "linear")!.id),
          `integration.list before sign-in: ${JSON.stringify(before)}`,
        )

        const signedOut = await mcpCall(w)

        expect(
          signedOut.code !== 0 && `${signedOut.stdout}${signedOut.stderr}`.includes("vibest auth login linear"),
          `a call before sign-in names the command for the user: ${signedOut.stdout}${signedOut.stderr}`,
        )

        const loopback = startLogin(w, "linear")
        const callback = await redirectOf(await loopback.url())
        await fetch(callback)
        const first = await loopback.done()
        expect(
          first.code === 0 && first.stdout.includes("Connected to linear"),
          `loopback login: ${first.stdout}${first.stderr}`,
        )

        const called = await mcpCall(w)
        expect(
          called.stdout.includes("signed in through OAuth"),
          `call after sign-in: ${called.stdout}${called.stderr}`,
        )

        const listed = await w.ok(["api", "integration.list"])
        expect(
          connectionsOf((JSON.parse(listed) as { data: ReadonlyArray<Integration> }).data, "linear") === "linear" &&
            !listed.includes("vbe-oauth"),
          `integration.list: ${listed}`,
        )

        fake.revoke()
        const rejected = await mcpCall(w)
        expect(rejected.code !== 0, `a call with a revoked grant fails: ${rejected.stdout}`)
        const afterReject = await integrations(w)
        expect(
          connectionsOf(afterReject, "linear") === "",
          `a rejected refresh removes the login: ${JSON.stringify(afterReject)}`,
        )

        fake.state.rejectRefresh = false
        const pasted = startLogin(w, "linear")
        pasted.paste(await redirectOf(await pasted.url()))
        const second = await pasted.done()
        expect(
          second.code === 0 && second.stdout.includes("Connected to linear"),
          `pasted login: ${second.stdout}${second.stderr}`,
        )
        expect((await mcpCall(w)).stdout.includes("signed in through OAuth"), "call after the pasted sign-in")

        const sealed = await fs.readFile(path.join(w.vibestHome, "secrets.enc"), "utf8")
        expect(!sealed.includes("vbe-oauth"), "secrets.enc holds no plaintext token")
        const files = await fs.readdir(w.vibestHome)
        expect(!files.includes("mcp-credentials.enc"), `no separate MCP credential file: ${files.join(", ")}`)
      } finally {
        fake.stop()
      }
    },
  },
]

export default checks
