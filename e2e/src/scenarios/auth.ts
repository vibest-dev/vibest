import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import {
  authRows,
  decisionServer,
  FAKE_KEY,
  integrations,
  localProvider,
  writeConfig,
} from "../fixtures/decision-provider.ts"
import { oauthMcpServer } from "../fixtures/oauth-mcp.ts"
import { binary, expect, type World } from "../world.ts"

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

const mcpCall = (w: World) => w.vibest(["mcp", "call", "linear", "whoami", "{}"])

const checks: ReadonlyArray<Check> = [
  {
    id: "AUTH1",
    title: "vibest auth ls shows every integration with its methods and connections, and no value",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await w.ok(["server", "start"])

        const before = await authRows(w)
        expect(/^Local judge\s+local\s+not connected$/m.test(before), `auth ls before any login: ${before}`)

        const login = await w.tty(["auth", "login", "local"], `${FAKE_KEY}\n`)
        expect(login.code === 0, `auth login local: ${login.stdout}`)

        const after = await authRows(w)
        expect(/^Local judge\s+Local judge\s+stored$/m.test(after), `auth ls after login: ${after}`)

        const json = await integrations(w)
        const jsonText = JSON.stringify(json)

        const local = json.find((i) => i.id === "local")

        expect(
          local?.methods.map((m) => m.type).join(",") === "key" && local.connections.length === 1,
          `local in auth ls: ${jsonText}`,
        )

        expect(!jsonText.includes(FAKE_KEY) && !after.includes(FAKE_KEY), "auth ls carries no key")
      } finally {
        decisions.stop()
      }
    },
  },
  {
    id: "AUTH2",
    title:
      "vibest auth login saves a key unechoed and encrypted; activate and remove behave as OpenCode; no listing shows a key",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await w.ok(["server", "start"])
        const refused = await w.vibest(["auth", "login", "local"])

        expect(
          refused.code !== 0 && refused.stderr.includes("API key input requires an interactive terminal"),
          `login without a terminal: ${refused.stderr}`,
        )

        const agent = await w.vibest(["auth", "login", "local"], { env: { VIBEST_SESSION_ID: "ses_agent" } })

        expect(
          agent.code !== 0 &&
            agent.stderr.trim() ===
              "Forbidden: vibest auth login is for the user, and agents never handle secret values\nNext (the user): Ask the user to run `vibest auth login local` in a terminal of their own.",
          `login from an agent: ${agent.stderr}`,
        )

        const login = await w.tty(["auth", "login", "local"], `${FAKE_KEY}\n`)
        expect(login.code === 0 && login.stdout.includes("Connected to Local judge"), `auth login: ${login.stdout}`)
        expect(!login.stdout.includes(FAKE_KEY), "the typed key is not echoed")

        const sealed = path.join(w.vibestHome, "secrets.enc")
        const stat = await fs.stat(sealed)
        expect((stat.mode & 0o777) === 0o600, `secrets.enc mode ${(stat.mode & 0o777).toString(8)}`)
        expect(!(await fs.readFile(sealed, "utf8")).includes(FAKE_KEY), "secrets.enc holds no plaintext key")

        const listed = await authRows(w)
        expect(/^Local judge\s+Local judge\s+stored$/m.test(listed), `auth ls: ${listed}`)

        const second = await w.tty(["auth", "login", "local"], `${FAKE_KEY}\n`)
        expect(second.code === 0, `second auth login: ${second.stdout}`)
        const switched = await w.ok(["auth", "activate", "local", "Local judge"])
        expect(switched.includes("Activated account for Local judge"), `activate: ${switched}`)

        const json = await integrations(w)
        const jsonText = JSON.stringify(json)
        expect(json.find((i) => i.id === "local")?.connections[0]?.label === "Local judge", `active first: ${jsonText}`)

        const credentials = JSON.stringify(await w.api("/api/credential"))

        for (const [where, text] of [
          ["auth ls", jsonText],
          ["credential.list", credentials],
        ] as const)
          expect(!text.includes(FAKE_KEY) && !text.includes('"value"'), `${where} carries no key: ${text}`)

        const exported = await w.vibest(["auth", "export"])
        expect(exported.code !== 0 && !exported.stdout.includes(FAKE_KEY), `auth export is gone: ${exported.stdout}`)

        const ambiguous = await w.vibest(["auth", "remove", "local"])
        expect(ambiguous.code !== 0, "remove without a credential needs a terminal")
        const out = await w.ok(["auth", "remove", "local", "Local judge 2"])
        expect(out.includes("Removed account from Local judge"), `remove: ${out}`)
        const left = await authRows(w)
        expect(
          /^Local judge\s+Local judge\s+stored$/m.test(left) && !left.includes("Local judge 2"),
          `after remove: ${left}`,
        )
      } finally {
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
        const before = await authRows(w)
        expect(/^linear\s+mcp_[0-9a-f]{16}\s+not connected$/m.test(before), `auth ls before sign-in: ${before}`)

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

        const listed = await authRows(w)
        expect(/^linear\s+linear\s+stored$/m.test(listed) && !listed.includes("vbe-oauth"), `auth ls: ${listed}`)

        fake.revoke()
        const rejected = await mcpCall(w)
        expect(rejected.code !== 0, `a call with a revoked grant fails: ${rejected.stdout}`)
        const afterReject = await authRows(w)
        expect(
          /^linear\s+mcp_\S+\s+not connected$/m.test(afterReject),
          `a rejected refresh removes the login: ${afterReject}`,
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

        const issued = fake.state.issued
        fake.moveIssuer()
        const moved = await mcpCall(w)
        expect(
          moved.code !== 0 && fake.state.issued === issued,
          `a refresh from an authorization server whose issuer changed is refused: ${moved.stdout}${moved.stderr}`,
        )

        const sealed = await fs.readFile(path.join(w.vibestHome, "secrets.enc"), "utf8")
        expect(!sealed.includes("vbe-oauth"), "secrets.enc holds no plaintext token")
        const files = await fs.readdir(w.vibestHome)
        expect(!files.includes("mcp-credentials.enc"), `no separate MCP credential file: ${files.join(", ")}`)

        const gone = await w.vibest(["mcp", "auth", "start", "linear"])
        expect(gone.code !== 0, `vibest mcp auth no longer exists: ${gone.stdout}`)
      } finally {
        fake.stop()
      }
    },
  },
]

export default checks
