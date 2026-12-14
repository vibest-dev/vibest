import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { expect, until } from "../world.ts"
import { sh } from "./fake-ssh.ts"
import { setup, stopVibestd, type Setup } from "./machines.ts"

type Environment = { status: string; why?: string }

const checks: ReadonlyArray<Check> = [
  {
    id: "M5",
    title:
      "clear failures: an unknown environment, vibest missing on the target (needs_upgrade), a vibest only the interactive login shell's rc puts on PATH, as bun and npm do, is found (the add reaches the vibestd already added), ssh exiting 255, the target being this vibestd, ssh refusing the key (needs_login, a call fails naming vibest environment login, which logs in and reconnects at once), and a different vibestd behind the target (unreachable saying so)",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)

        const failed = async (args: ReadonlyArray<string>, text: string) => {
          const r = args[0] === "run" ? await w.viaEntry(args, { env: s!.aEnv, asIs: true }) : await s!.onA(args)
          expect(r.code !== 0 && r.stderr.includes(text), `vibest ${args.join(" ")}: ${r.code} ${r.stderr}${r.stdout}`)
        }

        const unknownId = crypto.randomUUID()
        await failed(
          ["run", "--environment-id", unknownId, "--harness", "pi", "--", "x"],
          `unknown environment ${unknownId}`,
        )
        await failed(["environment", "add", "m", "bare-host"], "vibest is not installed on m")
        await failed(["environment", "add", "m", "refused-host"], "Connection refused")
        await failed(["environment", "add", "m", "self-host"], "m is this vibestd")
        expect(JSON.parse(await s.okA(["environment", "ls"])).data.length === 0, "a failed add was recorded")

        await s.okA(["environment", "add", "mb", "b-host"])

        const rcHome = path.join(w.root, "rc-home")
        await fs.mkdir(rcHome, { recursive: true })
        await fs.writeFile(path.join(rcHome, ".bash_profile"), 'echo "profile banner"\n. "$HOME/.bashrc"\n')
        await fs.writeFile(
          path.join(rcHome, ".bashrc"),
          `case $- in *i*) ;; *) return;; esac\necho "rc banner"\nexport PATH=${sh(s.bEnv.PATH)}\n`,
        )
        await failed(["environment", "add", "mrc", "rc-host"], "this is the vibestd already added as mb")

        await fs.writeFile(path.join(w.root, "login"), "")
        await stopVibestd(s.bEnv.VIBEST_HOME)

        await until(
          "mb needs_login",
          async () => {
            const m = (JSON.parse(await s!.okA(["environment", "ls"])) as { data: Array<Environment> }).data[0]

            return (
              m?.status === "needs_login" && m.why === "b-host wants a login typed by a person (a password or a code)"
            )
          },
          60_000,
        )
        await failed(
          ["harness", "ls", "--environment-id", s.bId],
          `${s.bId} needs a login typed by a person; in a terminal: vibest environment login ${s.bId}`,
        )

        const loggedIn = await s.onA(["environment", "login", s.bId])
        expect(
          loggedIn.code === 0 && loggedIn.stdout.includes('"status":"connected"'),
          `environment login: ${loggedIn.code} ${loggedIn.stderr}${loggedIn.stdout}`,
        )
        expect((await s.environmentState()) === "connected", "environment ls after environment login")

        await fs.writeFile(path.join(w.root, "down"), "")
        await stopVibestd(s.bEnv.VIBEST_HOME)
        await until("mb not connected", async () => (await s!.environmentState()) !== "connected", 60_000)
        await fs.rename(s.bEnv.VIBEST_HOME, path.join(s.b, "original-home"))
        await fs.mkdir(s.bEnv.VIBEST_HOME, { mode: 0o700 })
        await fs.rm(path.join(w.root, "down"))
        await until(
          "mb unreachable: a different vibestd",
          async () => {
            const m = (JSON.parse(await s!.okA(["environment", "ls"])) as { data: Array<Environment> }).data[0]

            return m?.status === "unreachable" && m.why?.startsWith("a different vibestd answers there (") === true
          },
          60_000,
        )
        await failed(
          ["harness", "ls", "--environment-id", s.bId],
          `${s.bId} is unreachable: a different vibestd answers there`,
        )
      } finally {
        await s?.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
