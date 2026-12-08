import fs from "node:fs/promises"
import path from "node:path"

import { note } from "../../../tools/reap.ts"
import type { Check } from "../check.ts"
import { ask, delegatingModel, piDir } from "../fake-model.ts"
import { binary, dbAt, expect, herdrPane, needs, runId, until, type World } from "../world.ts"
import { fakeSsh, sh } from "./fake-ssh.ts"
import { cloneB, noticesOf, stopVibestd, subModel, vibestOn } from "./machines.ts"

type Listed = {
  id: string
  state?: string
  agent?: string
  machine?: string
  runtime?: string
  terminal?: {
    runtime: string
    machine?: string
    target: { session?: string; pane?: string; name?: string; machine?: string }
  } | null
}

type Profile = { id: string; label: string; target: string; session: string; enabled?: boolean }

type MachineView = {
  runtimes?: Array<{ kind: string; status: string; here: { visible: boolean; as?: string; note?: string } }>
}

const setup = async (w: World, evidence: string) => {
  needs("pi", "herdr", "git")
  const bin = path.join(w.root, "bin")
  const b = path.join(w.root, "b")
  const a = path.join(w.root, "a")
  const empty = path.join(w.root, "empty-zdotdir")

  for (const dir of [bin, empty, ...["home", "tmp", "r", "s", "c"].flatMap((d) => [path.join(b, d), path.join(a, d)])])
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const subs = subModel()
  const main = delegatingModel("pi")
  const piA = await piDir(w, "pi-a", main.url)
  const piB = await piDir(w, "pi-b", subs.url)
  const loginPath = w.env().PATH!
  const sessions = { a: `${w.herdrSession}-a`, b: "default" }

  const xdg = (dir: string) => ({
    XDG_RUNTIME_DIR: path.join(dir, "r"),
    XDG_STATE_HOME: path.join(dir, "s"),
    XDG_CONFIG_HOME: path.join(dir, "c"),
  })

  const herdrEnv = {
    a: { ...xdg(a), PATH: `${bin}:${loginPath}`, PI_CODING_AGENT_DIR: piA, ZDOTDIR: empty },
    b: {
      ...xdg(b),
      PATH: loginPath,
      VIBEST_HOME: path.join(b, "home"),
      PI_CODING_AGENT_DIR: piB,
      TMPDIR: path.join(b, "tmp"),
      ZDOTDIR: empty,
    },
  }

  const servers: Array<ReturnType<typeof Bun.spawn>> = []

  const herdrOn =
    (side: "a" | "b") =>
    (...args: Array<string>) =>
      w.run(w.root, ["herdr", ...args], { env: herdrEnv[side] })

  const serve = async (side: "a" | "b") => {
    const server = Bun.spawn([Bun.which("herdr")!, "server", "--session", sessions[side]], {
      env: w.env(herdrEnv[side]),
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })

    server.unref()
    servers.push(server)
    note(server.pid, `herdr server --session ${sessions[side]}`, w.root)
    let socket = ""
    await until(
      `herdr session ${sessions[side]}`,
      async () => {
        const listed = await herdrOn(side)("session", "list", "--json")

        const found = (
          JSON.parse(listed.stdout || "{}") as {
            sessions?: Array<{ name: string; socket_path: string; running: boolean }>
          }
        ).sessions?.find((s) => s.name === sessions[side] && s.running)

        socket = found?.socket_path ?? ""

        return (
          socket !== "" &&
          (await fs.stat(socket).then(
            () => true,
            () => false,
          ))
        )
      },
      20_000,
    )

    return socket
  }

  const socketA = await serve("a")
  const bEnv = { ...herdrEnv.b, HERDR_SOCKET_PATH: undefined }

  const exports = Object.entries(bEnv)
    .flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${sh(v)}`]))
    .join(" ")

  const log = path.join(w.root, "ssh.log")
  await fs.writeFile(path.join(bin, "ssh"), fakeSsh(w.root, exports, empty), { mode: 0o755 })
  const bRepo = path.join(b, "shop")
  await cloneB(w, bRepo)

  const okB = async (args: ReadonlyArray<string>) => {
    const r = await w.run(bRepo, [binary, ...args], { env: bEnv })
    expect(r.code === 0, `B: vibest ${args.join(" ")} exited ${r.code}: ${r.stderr}${r.stdout}`)

    return r.stdout
  }

  await okB(["project", "add"])
  const aEnv = herdrEnv.a
  await w.stopServer()
  const serverA = await w.run(w.repository, [binary, "server", "start"], { env: aEnv })
  expect(serverA.code === 0, `A: vibest server start: ${serverA.stderr}`)
  await w.startEntry({
    harness: "pi",
    session: sessions.a,
    socket: socketA,
    env: { PI_CODING_AGENT_DIR: piA },
    processEnv: { ...aEnv, CLAUDE_CONFIG_DIR: undefined },
    timeoutMs: 60_000,
  })
  const { onA, okA } = vibestOn(w, aEnv)

  const herdrA = herdrOn("a")

  const profiles = async () => {
    const r = await herdrA("machine", "list", "--json")
    await fs.appendFile(
      path.join(evidence, "M7-herdr-machine-list.txt"),
      w.redact(`${r.code}\n${r.stdout}${r.stderr}\n`),
    )
    expect(r.code === 0, `herdr machine list on A: ${r.stderr}`)

    return JSON.parse(r.stdout) as Array<Profile>
  }

  const bDb = dbAt(bEnv.VIBEST_HOME)

  const notices = noticesOf(w)

  const stop = async () => {
    subs.stop()
    main.stop()
    await stopVibestd(bEnv.VIBEST_HOME)

    for (const side of ["a", "b"] as const) {
      await herdrOn(side)("session", "stop", sessions[side])
      await herdrOn(side)("session", "delete", sessions[side])
    }

    for (const server of servers) if (server.exitCode === null) server.kill("SIGKILL")
  }

  const herdrB = herdrOn("b")

  const serverB = async (name: string) => {
    const r = await herdrB("--session", sessions.b, "status", "server", "--json")
    await fs.appendFile(
      path.join(evidence, `M7-b-server-${name}.json`),
      w.redact(`${r.code}\n${r.stdout}${r.stderr}\n`),
    )

    return JSON.parse(r.stdout) as { running: boolean }
  }

  const stopB = async () => {
    const stopped = await herdrB("session", "stop", sessions.b)
    expect(stopped.code === 0, `herdr session stop on B: ${stopped.stdout}${stopped.stderr}`)
    await until("B's herdr session stopped", async () => !(await serverB("stopping")).running, 20_000)
  }

  return { sessions, bEnv, aEnv, onA, okA, okB, herdrA, serve, serverB, stopB, profiles, bDb, notices, log, subs, stop }
}

type Setup = Awaited<ReturnType<typeof setup>>

const checks: ReadonlyArray<Check> = [
  {
    id: "M7",
    title:
      "herdr terminals on another machine: an agent run --machine starts opens in herdr's default session on B; a run with no --agent runs as general, chosen on A, in B's row and in A's; a run with an agent B does not know is refused by B (exit 0, a note, refused in A's ls) and starts nothing there; machine add saves that session as a herdr machine on A (isolated XDG state, through herdr's own command); a plain herdr server on B is refused with a restart note and nothing saved; a run --machine row's address names B's pane under that machine; a prompt typed into that pane through herdr --machine starts a typed execution on B whose result arrives once; a profile removed in herdr is added back by the next ls; after B's session stops, B's vibestd starts it again for the next run --machine, whose notice arrives through the same saved machine; machine rm removes it",
    run: async (w, evidence) => {
      let s: Setup | undefined

      try {
        s = await setup(w, evidence)
        const label = `mb/${s.sessions.b}`
        await s.serve("b")
        const refused = await s.okA(["machine", "add", "mb", "b-host"])
        await w.writeEvidence(path.join(evidence, "M7-machine-add-refused.txt"), refused)
        expect(
          refused.includes(`herdr here could not add ${label}`) &&
            refused.includes("restart that session on mb once no agent runs there"),
          `machine add against B's plain herdr server: ${refused}`,
        )
        expect((await s.profiles()).length === 0, "herdr saved B's plain herdr server")
        await s.stopB()

        const listed = JSON.parse(await s.okA(["machine", "ls"])) as Array<MachineView>
        await w.writeEvidence(path.join(evidence, "M7-machine-ls-added.json"), JSON.stringify(listed, null, 2))
        const saved = await s.profiles()
        expect(
          saved.length === 1 && saved[0]!.label === label && saved[0]!.session === s.sessions.b,
          `A's herdr machines: ${JSON.stringify(saved)}`,
        )
        const machines = JSON.parse(await s.okA(["machine", "ls"])) as Array<MachineView>
        const herdr = machines[0]?.runtimes?.find((r) => r.kind === "herdr")
        expect(herdr?.here.visible === true && herdr.here.as === label, `machine ls: ${JSON.stringify(machines)}`)

        const printed = await runId(w, ["--machine", "mb", "pi", "--", ask("hseven")], { env: s.aEnv, asIs: true })

        const id8 = printed

        const bRow = (JSON.parse(await s.okB(["ls"])) as { sessions: Array<Listed> }).sessions.find(
          (r) => r.id === printed,
        )

        expect(bRow?.runtime === "herdr", `B's row: ${JSON.stringify(bRow)}`)
        expect(bRow?.agent === "general", `B's row ran as ${bRow?.agent}, not the default general`)

        const aRow = (JSON.parse(await s.okA(["ls"])) as { sessions: Array<Listed> }).sessions.find(
          (r) => r.id === printed,
        )

        expect(aRow?.agent === "general", `A's row: ${JSON.stringify(aRow)}`)

        const unknown = JSON.parse(
          await w.okViaEntry(["run", "--machine", "mb", "--agent", "nosuch", "pi", "--", ask("hnone")], {
            env: s.aEnv,
            asIs: true,
          }),
        ) as { id: string; notes?: Array<string> }

        expect(
          unknown.notes?.some((n) => n.startsWith("mb refused it: ") && n.includes("nosuch")) === true,
          `unknown agent on B: ${JSON.stringify(unknown)}`,
        )

        const refusedRow = (JSON.parse(await s.okA(["ls"])) as { sessions: Array<Listed> }).sessions.find(
          (r) => r.id === unknown.id,
        )

        expect(refusedRow?.state === "refused", `A's ls of the refused run: ${JSON.stringify(refusedRow)}`)

        const coordinator = await runId(w, ["--machine", "mb", "--agent", "coordinator", "pi", "--", ask("hcoord")], {
          env: s.aEnv,
          asIs: true,
        })

        const onB = (JSON.parse(await s.okB(["ls"])) as { sessions: Array<Listed> }).sessions
        expect(
          onB.find((r) => r.id === coordinator)?.agent === "coordinator",
          `B's rows: ${JSON.stringify(onB.map((r) => [r.id, r.agent]))}`,
        )
        expect(onB.length === 2, `the refused run left a session on B: ${onB.length}`)

        const bPane = () =>
          herdrPane(
            s!.bDb<{ terminal: string | null }>(
              "SELECT terminal FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1",
              bRow!.id,
            )?.terminal,
          )

        await until("B's row has its pane", () => bPane() !== undefined, 60_000)
        const name = bPane()!

        const shown = async () =>
          (JSON.parse(await s!.okA(["ls"])) as { sessions: Array<Listed> }).sessions.find(
            (r) => r.machine === "mb" && r.id === bRow!.id,
          )

        let first: Listed | undefined
        await until(
          "A's row has its terminal",
          async () => {
            first = await shown()

            return (first?.terminal?.target.pane ?? "") !== ""
          },
          60_000,
        )

        const matches = (row: Listed | undefined) =>
          row?.terminal?.target.session === s!.sessions.b &&
          row?.terminal?.target.pane === name &&
          row?.terminal?.target.machine === label

        expect(matches(first), `A's row: ${JSON.stringify(first)}`)
        await until("the first notice", () => s!.notices(id8, "hseven") === 1, 120_000)

        const typed = await s.herdrA("--machine", label, "pane", "run", name, ask("hstep"))
        expect(typed.code === 0, `herdr --machine pane run: ${typed.stdout}${typed.stderr}`)
        await until("B saw the typed execution", () => s!.subs.asked("hstep"), 120_000)
        await until(
          "B recorded a typed execution",
          () =>
            (s!.bDb<{ n: number }>(
              "SELECT count(*) AS n FROM execution WHERE session_id = ? AND typed IS NOT NULL",
              bRow!.id,
            )?.n ?? 0) === 1,
          60_000,
        )
        await until("the typed execution's notice", () => s!.notices(id8, "hstep") === 1, 120_000)

        const removedInHerdr = await s.herdrA("machine", "remove", saved[0]!.id)
        expect(removedInHerdr.code === 0, `herdr machine remove: ${removedInHerdr.stderr}`)
        const repaired = await shown()
        expect(matches(repaired), `ls after herdr machine remove: ${JSON.stringify(repaired)}`)
        expect(
          (await s.profiles()).some((p) => p.label === label && p.session === s!.sessions.b),
          "the profile was not added back",
        )

        const kept = (await s.profiles()).map((p) => p.id)
        await s.stopB()

        const again = await runId(w, ["--machine", "mb", "pi", "--", ask("hnine")], { env: s.aEnv, asIs: true })

        await until(
          "A's row of the agent after B's herdr session restarted has its terminal",
          async () => {
            const row = (JSON.parse(await s!.okA(["ls"])) as { sessions: Array<Listed> }).sessions.find(
              (r) => r.machine === "mb" && r.id === again,
            )

            return (
              row?.terminal?.target.session === s!.sessions.b &&
              /^w\d+:p\d+$/.test(row?.terminal?.target.pane ?? "") &&
              row?.terminal?.target.machine === label
            )
          },
          60_000,
        )
        expect(
          JSON.stringify((await s.profiles()).map((p) => p.id)) === JSON.stringify(kept),
          "A's saved herdr machine changed when B's session restarted",
        )

        await until("the notice after B's restart", () => s!.notices(again, "hnine") === 1, 120_000)

        const removed = JSON.parse(await s.okA(["machine", "rm", "mb"])) as { notes: Array<{ plugin: string }> }
        expect(
          !removed.notes.some((note) => note.plugin === "vibest.runtime-herdr"),
          `machine rm notes: ${JSON.stringify(removed)}`,
        )
        expect((await s.profiles()).length === 0, `A's herdr after machine rm: ${JSON.stringify(await s.profiles())}`)
        expect(s.notices(id8, "hseven") === 1, "the first notice repeated")
        await w.writeEvidence(path.join(evidence, "M7-ssh.log"), await fs.readFile(s.log, "utf8"))
      } finally {
        await s?.stop()
      }
    },
  },
]

export default checks
