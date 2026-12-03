import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { expect } from "../world.ts"
import { catalogServer, decisionServer, FAKE_KEY, localProvider, start, writeConfig } from "./providers.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "AUTH1",
    title: "vibest auth list shows every integration with its methods and connections, and no value",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, catalog.url)

        const before = await w.ok(["auth", "list"])
        expect(
          /^Local judge\s+local\s+not connected$/m.test(before) &&
            /^TypeSafe\s+typesafe-ai\s+not connected$/m.test(before),
          `auth list before any login: ${before}`,
        )

        const login = await w.tty(["auth", "login", "local"], `${FAKE_KEY}\n`)
        expect(login.code === 0, `auth login local: ${login.stdout}`)

        const after = await w.ok(["auth", "list"])
        expect(
          /^Local judge\s+Local judge\s+stored$/m.test(after) &&
            /^TypeSafe\s+typesafe-ai\s+not connected$/m.test(after),
          `auth list after login: ${after}`,
        )

        const jsonText = await w.ok(["auth", "list", "--format", "json"])

        const json = JSON.parse(jsonText) as Array<{
          id: string
          methods: Array<{ type: string }>
          connections: Array<unknown>
        }>

        const typesafe = json.find((i) => i.id === "typesafe-ai")

        expect(
          typesafe?.methods.map((m) => m.type).join(",") === "key,env" && typesafe.connections.length === 0,
          `typesafe in auth list json: ${jsonText}`,
        )

        expect(!jsonText.includes(FAKE_KEY) && !after.includes(FAKE_KEY), "auth list carries no key")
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

        const listed = await w.ok(["auth", "list"])
        expect(/^TypeSafe\s+TypeSafe\s+stored$/m.test(listed), `auth list: ${listed}`)

        const second = await w.tty(["auth", "login", "typesafe-ai"], `${FAKE_KEY}\n`)
        expect(second.code === 0, `second auth login: ${second.stdout}`)
        const switched = await w.ok(["auth", "switch", "typesafe-ai", "TypeSafe"])
        expect(switched.includes("Switched account for TypeSafe"), `switch: ${switched}`)

        const jsonText = await w.ok(["auth", "list", "--format", "json"])
        const json = JSON.parse(jsonText) as Array<{ connections: Array<{ label: string }> }>
        expect(json[0]?.connections[0]?.label === "TypeSafe", `active first: ${jsonText}`)

        const credentials = JSON.stringify(await w.api("/api/credential"))

        for (const [where, text] of [
          ["auth list --format json", jsonText],
          ["credential.list", credentials],
        ] as const)
          expect(!text.includes(FAKE_KEY) && !text.includes('"value"'), `${where} carries no key: ${text}`)

        const exported = await w.vibest(["auth", "export"])
        expect(exported.code !== 0 && !exported.stdout.includes(FAKE_KEY), `auth export is gone: ${exported.stdout}`)

        const ambiguous = await w.vibest(["auth", "logout", "typesafe-ai"])
        expect(ambiguous.code !== 0, "logout without a credential needs a terminal")
        const out = await w.ok(["auth", "logout", "typesafe-ai", "TypeSafe 2"])
        expect(out.includes("Removed account from TypeSafe"), `logout: ${out}`)
        const left = await w.ok(["auth", "list"])
        expect(/^TypeSafe\s+TypeSafe\s+stored$/m.test(left) && !left.includes("TypeSafe 2"), `after logout: ${left}`)
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
]

export default checks
