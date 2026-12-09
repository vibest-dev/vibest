import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { binary, expect, until } from "../world.ts"
import { sh } from "./fake-ssh.ts"
import { setup, stopVibestd, type Setup } from "./machines.ts"

type Machine = { state: string; why?: string }

const checks: ReadonlyArray<Check> = [
  {
    id: "M5",
    title:
      "clear failures: an unknown machine, vibest missing on the target (needs_update), a vibest only the interactive login shell's rc puts on PATH, as bun and npm do, is found (the add reaches the vibestd already added), ssh exiting 255, the target being this vibestd, agents running vibest connect, machine add or machine login, ssh refusing the key (needs_login, a call fails naming vibest machine login, which logs in and reconnects at once), and a different vibestd behind the target (unreachable saying so)",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)

        const failed = async (args: ReadonlyArray<string>, text: string) => {
          const r = args[0] === "run" ? await w.viaEntry(args, { env: s!.aEnv, asIs: true }) : await s!.onA(args)
          expect(r.code !== 0 && r.stderr.includes(text), `vibest ${args.join(" ")}: ${r.code} ${r.stderr}${r.stdout}`)
        }

        await failed(["run", "--machine", "nosuch", "pi", "--", "x"], `unknown machine "nosuch"`)
        await failed(["machine", "add", "m", "bare-host"], "vibest is not installed on m")
        await failed(["machine", "add", "m", "refused-host"], "Connection refused")
        await failed(["machine", "add", "m", "self-host"], "m is this vibestd")
        expect(
          (JSON.parse(await s.okA(["machine", "list"])) as { data: Array<Machine> }).data.length === 0,
          "a failed add was recorded",
        )

        await s.okA(["machine", "add", "mb", "b-host"])

        const rcHome = path.join(w.root, "rc-home")
        await fs.mkdir(rcHome, { recursive: true })
        await fs.writeFile(path.join(rcHome, ".bash_profile"), 'echo "profile banner"\n. "$HOME/.bashrc"\n')
        await fs.writeFile(
          path.join(rcHome, ".bashrc"),
          `case $- in *i*) ;; *) return;; esac\necho "rc banner"\nexport PATH=${sh(s.bEnv.PATH)}\n`,
        )
        await failed(["machine", "add", "mrc", "rc-host"], "this is the vibestd already added as mb")

        const agent = { VIBEST_SESSION_ID: crypto.randomUUID() }

        for (const args of [["connect"], ["machine", "add", "x", "b-host"]]) {
          const r = await w.run(w.repository, [binary, ...args], { env: { ...s.aEnv, ...agent } })
          expect(
            r.code !== 0 && /agent may not run|only the user/.test(r.stderr),
            `agent ran vibest ${args.join(" ")}: ${r.stderr}`,
          )
        }

        await fs.writeFile(path.join(w.root, "login"), "")
        await stopVibestd(s.bEnv.VIBEST_HOME)

        await until(
          "mb needs_login",
          async () => {
            const m = (JSON.parse(await s!.okA(["machine", "list"])) as { data: Array<Machine> }).data[0]

            return (
              m?.state === "needs_login" && m.why === "b-host wants a login typed by a person (a password or a code)"
            )
          },
          60_000,
        )
        await failed(
          ["harness", "list", "--machine", "mb"],
          "mb needs a login typed by a person; in a terminal: vibest machine login mb",
        )

        const agentLogin = await w.run(w.repository, [binary, "machine", "login", "mb"], {
          env: { ...s.aEnv, ...agent },
        })

        expect(
          agentLogin.code !== 0 && /agent may not run|only the user/.test(agentLogin.stderr),
          `agent ran machine login: ${agentLogin.stderr}`,
        )
        const loggedIn = await s.onA(["machine", "login", "mb"])
        expect(
          loggedIn.code === 0 && loggedIn.stdout.includes("logged in to mb: connected"),
          `machine login: ${loggedIn.code} ${loggedIn.stderr}${loggedIn.stdout}`,
        )
        expect((await s.machineState()) === "connected", "machine list after machine login")

        await fs.writeFile(path.join(w.root, "down"), "")
        await stopVibestd(s.bEnv.VIBEST_HOME)
        await until("mb not connected", async () => (await s!.machineState()) !== "connected", 60_000)
        await fs.rename(path.join(s.bEnv.VIBEST_HOME, "identity.json"), path.join(s.b, "identity.json.old"))
        await fs.rm(path.join(w.root, "down"))
        await until(
          "mb unreachable: a different vibestd",
          async () => {
            const m = (JSON.parse(await s!.okA(["machine", "list"])) as { data: Array<Machine> }).data[0]

            return m?.state === "unreachable" && m.why?.startsWith("a different vibestd answers there (") === true
          },
          60_000,
        )
        await failed(["harness", "list", "--machine", "mb"], "mb is unreachable: a different vibestd answers there")
      } finally {
        await s?.stop()
      }
    },
  },
]

export default checks
