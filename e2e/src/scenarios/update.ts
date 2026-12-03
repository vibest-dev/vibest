import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { ask, holdsSlowMessageModel, piDir } from "../fake-model.ts"
import {
  alive,
  binary,
  buildVersion,
  checkout,
  copyCompiled,
  expect,
  harnesses,
  method,
  readDb,
  SESSIONS,
  Skip,
  until,
  type World,
} from "../world.ts"
import { dropHerdrSession, project } from "./inbox.ts"

const swapOnce = (bytes: Buffer, from: string, to: string) => {
  const at = bytes.indexOf(from)
  expect(at >= 0 && bytes.indexOf(from, at + 1) < 0 && from.length === to.length, `cannot swap ${from} for ${to}`)
  bytes.write(to, at)
}

const olderProtocol = (bytes: Buffer, protocol: number) => {
  const found = [...bytes.toString("latin1").matchAll(new RegExp(`PROTOCOL\\d* = ${protocol}\\b`, "g"))]
  expect(found.length === 1, `expected one PROTOCOL = ${protocol}, found ${found.length}`)
  const from = found[0]![0]
  swapOnce(bytes, from, from.replace(/\d+$/, String(protocol - 1).padStart(String(protocol).length)))
}

const olderVersion = (bytes: Buffer, version: string) => {
  const found = [
    ...bytes
      .toString("latin1")
      .matchAll(new RegExp(`var VERSION\\d* = "${buildVersion.replaceAll(".", "\\.")}";`, "g")),
  ]

  expect(found.length === 1, `expected one var VERSION = "${buildVersion}", found ${found.length}`)
  const from = found[0]![0]

  swapOnce(bytes, from, from.replace(buildVersion, version))
}

const olderVibest = async (w: World, share: string, version: string, protocol: number) => {
  const dir = path.join(share, "versions", version)
  const bin = path.join(dir, "bin", "vibest")
  const daemon = path.join(dir, "libexec", "vibestd")
  const olderHarnesses = path.join(dir, "harnesses")
  await fs.mkdir(path.dirname(bin), { recursive: true })
  await fs.mkdir(path.dirname(daemon), { recursive: true })
  await fs.cp(harnesses, olderHarnesses, { recursive: true })
  const extension = path.join(olderHarnesses, "pi", "extension.mjs")
  const source = Buffer.from(await fs.readFile(extension))
  olderProtocol(source, protocol)
  const older = source.toString().replace(/var VERSION = "[^"]+";/, `var VERSION = "${version}";`)
  expect(older !== source.toString(), `${extension}: its version was not found`)
  await fs.writeFile(extension, older)

  const builtDaemon = await w.run(path.join(checkout, "packages", "cli"), [
    process.execPath,
    "script/build.ts",
    daemon,
    `bun-${process.platform}-${process.arch}`,
    "--no-bytecode",
    "--prebuilt-harnesses",
    olderHarnesses,
  ])

  expect(builtDaemon.code === 0, `olderVibest daemon build exited ${builtDaemon.code}: ${out(builtDaemon)}`)
  const bytes = Buffer.from(await fs.readFile(daemon))
  olderProtocol(bytes, protocol)
  olderVersion(bytes, version)
  await fs.writeFile(daemon, bytes, { mode: 0o755 })

  if (process.platform === "darwin") {
    const signed = await w.run(dir, ["codesign", "--force", "-s", "-", daemon])
    expect(signed.code === 0, `codesign: ${out(signed)}`)
  }

  const cargo = Bun.which("cargo")

  const cargoTarget = process.env.CARGO_TARGET_DIR
    ? path.resolve(checkout, process.env.CARGO_TARGET_DIR)
    : path.join(checkout, "target")

  const builtCli = await w.run(checkout, [cargo ?? "cargo", "build", "--package", "vibest"], {
    env: {
      ...(cargo !== null && { PATH: `${path.dirname(cargo)}:${w.env().PATH}` }),
      ...(process.env.CARGO_TARGET_DIR !== undefined && { CARGO_TARGET_DIR: cargoTarget }),
      ...(process.env.CARGO_HOME !== undefined && { CARGO_HOME: process.env.CARGO_HOME }),
      ...(process.env.RUSTUP_HOME !== undefined && { RUSTUP_HOME: process.env.RUSTUP_HOME }),
      VIBEST_VERSION: version,
      VIBEST_PROTOCOL: String(protocol - 1),
    },
    timeoutMs: 300_000,
  })

  expect(builtCli.code === 0, `olderVibest cli build exited ${builtCli.code}: ${out(builtCli)}`)
  await fs.copyFile(path.join(cargoTarget, "debug", "vibest"), bin)
  await fs.chmod(bin, 0o755)

  return bin
}

const out = (r: { stdout: string; stderr: string }) => `${r.stdout}${r.stderr}`.replace(/\r/g, "")

const buildProtocol = async () =>
  Number(/PROTOCOL = (\d+)/.exec(await fs.readFile(path.join(harnesses, "pi", "extension.mjs"), "utf8"))![1])

const pathWithoutExtraVibests = async (w: World) => {
  const own = await fs.realpath(binary)
  const dirs = (w.env().PATH ?? "").split(":").filter(Boolean)

  const kept = await Promise.all(
    dirs.map(async (dir) => {
      const real = await fs.realpath(path.join(dir, "vibest")).catch(() => undefined)

      return real === undefined || real === own ? [dir] : []
    }),
  )

  return kept.flat().join(":")
}

const olderAgents = async (
  w: World,
  tag: string,
  link: string,
  env: Record<string, string>,
  modelUrl: string,
  version: string,
) => {
  const session = `${w.herdrSession}-${tag}`
  const repo = await project(w, tag)
  const agentDir = await piDir(w, `pi-${tag}`, modelUrl)
  const vibest = (args: ReadonlyArray<string>, timeoutMs = 120_000) => w.run(repo, [link, ...args], { env, timeoutMs })

  const read = (where: string, arg: string) => {
    const db = readDb(path.join(w.vibestHome, "vibest.db"))

    try {
      return db
        .query<{ id: string; harness_session_id: string | null; pid: number | null; version: string | null }, [string]>(
          `SELECT s.id, s.harness_session_id, s.pid, s.version FROM ${SESSIONS} s WHERE ${where}`,
        )
        .get(arg)
    } finally {
      db.close()
    }
  }

  const entryRow = () =>
    read(`s.agent_type = 'coordinator' AND s.ended_at IS NULL AND s.directory LIKE ?`, `%/${path.basename(repo)}`)

  const reported = (row: ReturnType<typeof entryRow>, v: string) =>
    row?.version === v && row.harness_session_id !== null && row.pid !== null

  await w.stopDaemon()
  const started = await vibest(["daemon"])
  expect(started.code === 0, `the older vibest daemon exited ${started.code}: ${out(started)}`)
  await w.startEntry({
    harness: "pi",
    session,
    cwd: repo,
    env: { PI_CODING_AGENT_DIR: agentDir },
    processEnv: env,
    bin: link,
    timeoutMs: 60_000,
  })

  const ran = await w.viaEntry(
    ["run", "--runtime", "herdr", "pi", "--session", session, "--env", `PI_CODING_AGENT_DIR=${agentDir}`, ask("zero")],
    { cwd: repo, env, bin: link, timeoutMs: 120_000 },
  )

  expect(ran.code === 0, `vibest run exited ${ran.code}: ${out(ran)}`)
  const sub = (JSON.parse(ran.stdout) as { id: string }).id
  await until(
    "both agents report the older integration and their conversations",
    () => reported(entryRow(), version) && reported(read("s.id = ?", sub), version),
    120_000,
  )
  const before = { entry: entryRow()!, sub: read("s.id = ?", sub)! }
  const daemonBefore = await w.daemonPid()

  const restartedOnBuild = async () => {
    const daemonAfter = await w.daemonPid()
    expect(daemonAfter !== undefined && daemonAfter !== daemonBefore, `vibestd ${daemonBefore} -> ${daemonAfter}`)

    const ps = (field: string, pid: number) =>
      Bun.spawnSync(["ps", "-o", `${field}=`, "-p", String(pid)])
        .stdout.toString()
        .trim()

    const parent = Number(ps("ppid", daemonAfter!))
    expect(
      parent === 1 || !ps("command", parent).includes("vibest"),
      `vibestd ${daemonAfter} is a child of ${parent} (${ps("command", parent)}), which may never reap it`,
    )

    for (const [name, row, now] of [
      ["subagent", before.sub, () => read("s.id = ?", sub)],
      ["entry session", before.entry, entryRow],
    ] as const) {
      await until(
        `the ${name} restarted on this integration`,
        () => reported(now(), buildVersion) && now()!.pid !== row.pid,
        120_000,
      ).catch(async (e: Error) => {
        const log = await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(() => "")
        throw new Error(`${e.message}; row ${JSON.stringify(now())}\nvibestd.log:\n${log.slice(-4000)}`)
      })
      expect(now()?.id === row.id, `the ${name}'s session changed: ${row.id} -> ${now()?.id}`)
      expect(
        now()?.harness_session_id === row.harness_session_id,
        `the ${name}'s conversation changed: ${row.harness_session_id} -> ${now()?.harness_session_id}`,
      )
      expect(!alive(row.pid!), `the ${name}'s old harness ${row.pid} still runs`)
    }
  }

  return { repo, vibest, before, restartedOnBuild }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "U1",
    title:
      "update reads the latest version where vibest was installed from (npm's registry or the GitHub release) and installs nothing when it is this version; a build installs nothing; --stable reads the newest stable release, --beta the newest of either channel, and without either the channel of this version",
    run: async (w) => {
      await w.stopDaemon()
      const cleanPath = await pathWithoutExtraVibests(w)
      const r = await w.vibest(["update"], { env: { PATH: cleanPath }, timeoutMs: 60_000 })
      const said = `exit ${r.code}: ${r.stdout}${r.stderr}`

      if (method === "build")
        expect(
          r.code === 0 &&
            /^this vibest \(.+\) was not installed by npm or install\.sh; nothing to install\.\n$/.test(r.stdout),
          said,
        )
      else
        expect(
          r.code === 0 && r.stdout === `Checking for a newer vibest…\nvibest ${buildVersion} is up to date\n`,
          said,
        )
      const version = await w.ok(["--version"], { env: { PATH: cleanPath } })
      expect(version.trim() === `vibest v${buildVersion}`, `vibest --version after update: ${version}`)

      if (method === "build") return
      const [stable, beta] = ["0.0.0", "0.0.1-beta.0"]

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (req) => {
          const at = new URL(req.url).pathname

          if (at === "/-/package/@vibest/cli/dist-tags") return Response.json({ latest: stable, beta })

          if (at === "/releases/latest/download/version") return new Response(`${stable}\n`)

          if (at === "/releases.atom")
            return new Response(
              [beta, stable]
                .map((v) => `<link href="https://github.com/vibest-dev/vibest/releases/tag/v${v}"/>`)
                .join("\n"),
            )

          return new Response("not found", { status: 404 })
        },
      })

      try {
        const env = {
          PATH: cleanPath,
          npm_config_registry: `http://127.0.0.1:${server.port}`,
          VIBEST_DOWNLOAD_URL: undefined,
          VIBEST_RELEASES_URL: `http://127.0.0.1:${server.port}/releases`,
        }

        const update = async (args: ReadonlyArray<string>) => {
          const u = await w.vibest(["update", ...args], { env, timeoutMs: 60_000 })

          return { code: u.code, said: `${u.stdout}${u.stderr}` }
        }

        const upToDate = `vibest ${buildVersion} is up to date`
        const onStable = `${upToDate} (the newest stable release is ${stable})`
        const onBeta = `${upToDate} (the newest release is ${beta})`
        const pinned = await update(["--stable"])
        expect(pinned.code === 0 && pinned.said.includes(onStable), `update --stable: ${pinned.said}`)
        const any = await update(["--beta"])
        expect(any.code === 0 && any.said.includes(onBeta), `update --beta: ${any.said}`)
        const own = await update([])
        const ownChannel = buildVersion.includes("-") ? onBeta : onStable
        expect(own.code === 0 && own.said.includes(ownChannel), `update on ${buildVersion}: ${own.said}`)
        const both = await update(["--beta", "--stable"])
        expect(both.code !== 0 && both.said.includes("--beta and --stable"), `update --beta --stable: ${both.said}`)
      } finally {
        await server.stop(true)
      }
    },
  },
  {
    id: "U11",
    title:
      "one vibest update run by an older vibest that speaks an older protocol installs this build, hands vibestd over, and the installed vibest restarts the agents still on the old integration in place",
    run: async (w) => {
      for (const bin of ["pi", "herdr"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const protocol = await buildProtocol()
      const version = buildVersion.replace(/\d/g, "0")
      const model = holdsSlowMessageModel()
      await fs.mkdir(path.join(w.root, "u11-install"), { recursive: true })
      const root = await fs.realpath(path.join(w.root, "u11-install"))
      const share = path.join(root, "share")
      const bin = path.join(root, "bin")
      const link = path.join(bin, "vibest")
      const release = path.join(root, "release")
      const archive = `vibest-${process.platform}-${process.arch}.tar.gz`
      await copyCompiled(release)
      await fs.cp(harnesses, path.join(release, "harnesses"), { recursive: true })

      const packed = await w.run(root, [
        "tar",
        "-czf",
        path.join(root, archive),
        "-C",
        release,
        "bin",
        "libexec",
        "harnesses",
      ])

      expect(packed.code === 0, `tar: ${out(packed)}`)

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (req) => {
          const url = new URL(req.url).pathname

          if (url === "/version") return new Response(`${buildVersion}\n`)

          if (url === "/install.sh") return new Response(Bun.file(path.join(checkout, "packages", "cli", "install.sh")))

          if (url === `/${archive}`) return new Response(Bun.file(path.join(root, archive)))

          return new Response("not found", { status: 404 })
        },
      })

      try {
        const old = await olderVibest(w, share, version, protocol)
        await fs.mkdir(bin, { recursive: true })
        await fs.symlink(old, link)
        await fs.writeFile(path.join(share, "bin"), `${bin}\n`)
        await fs.writeFile(path.join(share, "current"), `${version}\n`)

        const env = {
          PATH: `${bin}:${w.env().PATH}`,
          VIBEST_DOWNLOAD_URL: `http://127.0.0.1:${server.port}`,
          npm_config_registry: "http://127.0.0.1:9",
        }

        const agents = await olderAgents(w, "u11", link, env, model.url, version)

        const updated = await agents.vibest(["update", "--yes"], 300_000)
        const said = out(updated)
        expect(updated.code === 0, `vibest update exited ${updated.code}: ${said}`)
        expect(
          said.includes(`vibest ${buildVersion} installed (was ${version})`) &&
            said.includes("vibestd handed over; agents kept running") &&
            said.includes("Restarting ") &&
            said.includes(agents.before.entry.id) &&
            said.includes(agents.before.sub.id),
          `unexpected: ${said}`,
        )
        expect(!said.includes("IncompatibleDaemon"), `the older vibest talked to the new vibestd: ${said}`)
        expect(
          (await fs.readlink(link)) === path.join(share, "versions", buildVersion, "bin", "vibest"),
          `${link} does not point at ${buildVersion}`,
        )
        await agents.restartedOnBuild()
      } finally {
        model.stop()
        await server.stop(true)
        await w.stopDaemon()
        await dropHerdrSession(w, `${w.herdrSession}-u11`)
      }
    },
  },
  {
    id: "U12",
    title:
      "vibest update run by this build replaces a vibestd that an older vibest on an older protocol runs, and restarts the agents still on the old integration in place",
    run: async (w) => {
      for (const bin of ["pi", "herdr"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const version = buildVersion.replace(/\d/g, "0")
      const model = holdsSlowMessageModel()
      await fs.mkdir(path.join(w.root, "u12-install"), { recursive: true })
      const root = await fs.realpath(path.join(w.root, "u12-install"))

      try {
        const old = await olderVibest(w, path.join(root, "share"), version, await buildProtocol())
        const env = { PATH: `${path.dirname(old)}:${w.env().PATH}` }
        const agents = await olderAgents(w, "u12", old, env, model.url, version)

        const updated = await w.vibest(["update", "--yes"], { cwd: agents.repo, timeoutMs: 300_000 })
        const said = out(updated)
        expect(updated.code === 0, `vibest update exited ${updated.code}: ${said}`)
        expect(
          said.includes("vibestd handed over; agents kept running") &&
            said.includes("Restarting ") &&
            said.includes(agents.before.entry.id) &&
            said.includes(agents.before.sub.id),
          `unexpected: ${said}`,
        )
        await agents.restartedOnBuild()
      } finally {
        model.stop()
        await w.stopDaemon()
        await dropHerdrSession(w, `${w.herdrSession}-u12`)
      }
    },
  },
]

export default checks
