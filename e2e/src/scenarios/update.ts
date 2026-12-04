import fs from "node:fs/promises"
import path from "node:path"

import { detectPlatformTarget } from "@vibest/cli/platform-target"

import type { Check } from "../check.ts"
import { ask, holdsSlowMessageModel, piDir } from "../fake-model.ts"
import {
  alive,
  binary,
  buildVersion,
  checkout,
  copyCompiled,
  expect,
  method,
  packs,
  paneOf,
  readDb,
  SESSIONS,
  Skip,
  until,
  type World,
} from "../world.ts"
import { installers, packageRegistry, runnerDir } from "../world/package-managers.ts"
import { NEWER_VERSION, OLDER_VERSION, releaseBuild, THIS_COMMIT } from "../world/release-build.ts"
import { dropHerdrSession, project } from "./inbox.ts"

const out = (r: { stdout: string; stderr: string }) => `${r.stdout}${r.stderr}`.replace(/\r/g, "")

const archive = `vibest-${detectPlatformTarget()}.tar.gz`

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

const workDir = async (w: World, name: string) => {
  await fs.mkdir(path.join(w.root, name), { recursive: true })

  return fs.realpath(path.join(w.root, name))
}

const serve = (routes: Map<string, () => Response>) => {
  const asked: Array<string> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const at = new URL(req.url).pathname
      asked.push(at)
      const route = routes.get(at)

      return route === undefined ? new Response("not found", { status: 404 }) : route()
    },
  })

  return { url: `http://127.0.0.1:${server.port}`, asked, stop: () => server.stop(true) }
}

const sha256 = async (file: string) =>
  new Bun.CryptoHasher("sha256").update(await Bun.file(file).arrayBuffer()).digest("hex")

const packThis = async (w: World, root: string) => {
  const files = path.join(root, "this-release")
  await copyCompiled(files)
  const tarball = path.join(root, archive)
  const packed = await w.run(root, ["tar", "-czf", tarball, "-C", files, "bin", "libexec"])
  expect(packed.code === 0, `tar: ${out(packed)}`)

  return tarball
}

const thisRelease = async (w: World, root: string) => {
  const tarball = await packThis(w, root)
  const sum = await sha256(tarball)

  return serve(
    new Map([
      ["/version", () => new Response(`${buildVersion}\n`)],
      [`/${archive}`, () => new Response(Bun.file(tarball))],
      ["/SHA256SUMS", () => new Response(`${sum}  ${archive}\n`)],
    ]),
  )
}

const thisInstall = async (w: World, root: string) => {
  await packThis(w, root)
  const share = path.join(root, "share")
  const bin = path.join(root, "bin")
  const script = path.join(checkout, "packages", "cli", "install.sh")

  const installed = await w.run(root, ["sh", "-c", 'curl -fsSL "$0" | sh', `file://${script}`], {
    env: { VIBEST_DOWNLOAD_URL: `file://${root}`, VIBEST_INSTALL: share, VIBEST_BIN: bin },
    timeoutMs: 120_000,
  })

  expect(installed.code === 0, `install.sh of this build exited ${installed.code}: ${out(installed)}`)
  const link = path.join(bin, "vibest")
  const linked = path.join(share, "versions", buildVersion, "bin", "vibest")

  const vibest = (args: ReadonlyArray<string>, env: Record<string, string>, timeoutMs = 120_000) =>
    w.run(w.repository, [link, ...args], { env: { PATH: `${bin}:${w.env().PATH}`, ...env }, timeoutMs })

  return { link, linked, share, bin, vibest }
}

const unchanged = async (
  w: World,
  install: Awaited<ReturnType<typeof thisInstall>>,
  vibestd: number | undefined,
  said: string,
) => {
  expect(
    (await fs.readlink(install.link)) === install.linked,
    `${install.link} no longer links to ${install.linked}: ${said}`,
  )
  const versions = await fs.readdir(path.join(install.share, "versions"))
  expect(
    versions.length === 1 && versions[0] === buildVersion,
    `${install.share}/versions holds ${versions.join(", ")} after a failed update: ${said}`,
  )
  expect(
    vibestd !== undefined && (await w.serverPid()) === vibestd && alive(vibestd),
    `vibestd ${vibestd} was touched: ${said}`,
  )
}

const npmTarballs = (dir: string, version: string) => [
  path.join(dir, `vibest-cli-${version}.tgz`),
  path.join(dir, `vibest-cli-${detectPlatformTarget()}-${version}.tgz`),
]

const npmInstall = async (w: World, prefix: string, tarballs: ReadonlyArray<string>) => {
  const installed = await w.run(
    w.root,
    ["npm", "install", "-g", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", prefix, ...tarballs],
    { timeoutMs: 180_000, env: { PATH: [runnerDir("npm"), w.env().PATH].join(":") } },
  )

  expect(installed.code === 0, `npm install -g --prefix ${prefix} exited ${installed.code}: ${out(installed)}`)

  return path.join(prefix, "bin", "vibest")
}

const registry = (latest: string) =>
  serve(new Map([["/-/package/@vibest/cli/dist-tags", () => Response.json({ latest, beta: latest })]]))

type ServerStatus = { server: { version?: string; command?: ReadonlyArray<string> } }

const managerUpdate = (kind: keyof typeof installers) => async (w: World) => {
  if (packs === undefined) throw new Skip("needs this build's npm tarballs (pnpm verify)")
  const manager = kind.replace("-prefix", "")

  if (!Bun.which(manager)) throw new Skip(`${manager} not on PATH`)
  const root = await workDir(w, `u18-${kind}`)
  const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "npm")
  const registry = await packageRegistry([packs, newer], NEWER_VERSION)

  try {
    const installed = await installers[kind](w, root, registry.url)

    const vibest = (args: ReadonlyArray<string>, timeoutMs = 120_000) =>
      w.run(w.repository, [installed.link, ...args], { env: installed.env, timeoutMs })

    const before = await vibest(["--version"])
    expect(
      before.stdout.trim() === `vibest v${buildVersion}`,
      `vibest --version after ${manager} install: ${out(before)}`,
    )
    const started = await vibest(["server", "start"])
    expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
    const vibestd = await w.serverPid()

    const updated = await vibest(["update", "--yes"], 300_000)
    const said = out(updated)
    expect(
      updated.code === 0 &&
        said.includes(`vibest ${NEWER_VERSION} installed (was ${buildVersion})`) &&
        said.includes("vibestd replaced"),
      `vibest update exited ${updated.code}: ${said}`,
    )

    const status = await w.vibest(["status"])
    const running = (JSON.parse(status.stdout) as ServerStatus).server

    const now = await w.serverPid()
    expect(
      running.version === NEWER_VERSION &&
        running.command?.[0]?.startsWith(root) === true &&
        now !== undefined &&
        now !== vibestd,
      `vibestd ${vibestd} -> ${now} after the update: ${out(status)}`,
    )

    const fetched = registry.asked.filter((at) =>
      at.startsWith(`/tarballs/${NEWER_VERSION}/vibest-cli-${detectPlatformTarget()}`),
    )

    expect(
      fetched.length === 1,
      `vibest ${NEWER_VERSION} was downloaded ${fetched.length} times: ${registry.asked.join(" ")}`,
    )
  } finally {
    await registry.stop()
    await w.stopServer()
  }
}

const olderInstall = async (w: World, root: string) => {
  const release = await releaseBuild(OLDER_VERSION)
  const share = path.join(root, "share")
  const bin = path.join(root, "bin")

  const installed = await w.run(root, ["sh", "-c", 'curl -fsSL "$0" | sh', `file://${release}/github/install.sh`], {
    env: { VIBEST_DOWNLOAD_URL: `file://${release}/github`, VIBEST_INSTALL: share, VIBEST_BIN: bin },
    timeoutMs: 120_000,
  })

  expect(
    installed.code === 0 && out(installed).includes(`vibest ${OLDER_VERSION} installed`),
    `install.sh of vibest ${OLDER_VERSION} exited ${installed.code}: ${out(installed)}`,
  )

  return { link: path.join(bin, "vibest"), share, bin }
}

const olderAgents = async (w: World, tag: string, link: string, env: Record<string, string>, modelUrl: string) => {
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

  await w.stopServer()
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
    () => reported(entryRow(), OLDER_VERSION) && reported(read("s.id = ?", sub), OLDER_VERSION),
    120_000,
  )
  const created = await vibest(["task", "create", "Ship login"])
  expect(created.code === 0, `vibest task create exited ${created.code}: ${out(created)}`)
  const issue = (JSON.parse(created.stdout) as { id: string }).id.replace(/^tsk_/, "iss_")
  const before = { entry: entryRow()!, sub: read("s.id = ?", sub)! }
  const panes = { entry: paneOf(w, before.entry.id), sub: paneOf(w, sub) }
  const serverBefore = await w.serverPid()

  const restartedOnBuild = async (run: typeof vibest = vibest) => {
    const serverAfter = await w.serverPid()
    expect(serverAfter !== undefined && serverAfter !== serverBefore, `vibestd ${serverBefore} -> ${serverAfter}`)

    const ps = (field: string, pid: number) =>
      Bun.spawnSync(["ps", "-o", `${field}=`, "-p", String(pid)])
        .stdout.toString()
        .trim()

    const parent = Number(ps("ppid", serverAfter!))
    expect(
      parent === 1 || !ps("command", parent).includes("vibest"),
      `vibestd ${serverAfter} is a child of ${parent} (${ps("command", parent)}), which may never reap it`,
    )

    const status = await run(["status"])
    const vibestd = (JSON.parse(status.stdout) as { server: { version?: string } }).server
    expect(vibestd.version === buildVersion, `vibest status after the update: ${out(status)}`)

    for (const [name, row, now, pane] of [
      ["subagent", before.sub, () => read("s.id = ?", sub), panes.sub],
      ["entry session", before.entry, entryRow, panes.entry],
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
      expect(pane !== undefined && paneOf(w, row.id) === pane, `the ${name} left its pane ${pane}`)
    }

    const listed = await run(["ls"])
    const ids = (JSON.parse(listed.stdout) as { sessions: Array<{ id: string }> }).sessions.map((s) => s.id)
    expect(ids.includes(before.entry.id) && ids.includes(sub), `vibest ls after the update: ${out(listed)}`)
    const issues = await run(["issue", "ls"])
    expect(
      (JSON.parse(issues.stdout) as Array<{ id: string }>).some((t) => t.id === issue),
      `vibest issue ls after the update: ${out(issues)}`,
    )
  }

  return { repo, vibest, before, restartedOnBuild }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "U1",
    title:
      "update reads the latest version where vibest was installed from (npm's registry or the GitHub release) and installs nothing when it is this version; a build installs nothing; --stable reads the newest stable release, --beta the newest of either channel, and without either the channel of this version",
    run: async (w) => {
      await w.stopServer()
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
      "an older release installed with install.sh, running vibestd and Pi agents, updates itself with one vibest update to this build: vibestd answers with this version, the agents restart in their panes on the same sessions and conversations, sessions are still listed, the tasks the older release made are listed as issues, and a second vibest update keeps vibestd",
    run: async (w) => {
      for (const bin of ["pi", "herdr"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const model = holdsSlowMessageModel()
      const root = await workDir(w, "u11-install")
      const release = await thisRelease(w, root)

      try {
        const older = await olderInstall(w, root)

        const env = {
          PATH: `${older.bin}:${w.env().PATH}`,
          VIBEST_DOWNLOAD_URL: release.url,
          npm_config_registry: "http://127.0.0.1:9",
        }

        const agents = await olderAgents(w, "u11", older.link, env, model.url)

        const updated = await agents.vibest(["update", "--yes"], 300_000)
        const said = out(updated)
        expect(updated.code === 0, `vibest update exited ${updated.code}: ${said}`)
        expect(
          said.includes(`vibest ${buildVersion} installed (was ${OLDER_VERSION})`) &&
            said.includes("vibestd replaced; agents kept running") &&
            said.includes("Restarting ") &&
            said.includes(agents.before.entry.id) &&
            said.includes(agents.before.sub.id),
          `unexpected: ${said}`,
        )
        expect(
          (await fs.readlink(older.link)) === path.join(older.share, "versions", buildVersion, "bin", "vibest"),
          `${older.link} does not point at ${buildVersion}`,
        )
        await agents.restartedOnBuild()

        const vibestd = await w.serverPid()
        const again = await agents.vibest(["update", "--yes"], 120_000)
        expect(
          again.code === 0 &&
            out(again).includes(`vibest ${buildVersion} is up to date`) &&
            (await w.serverPid()) === vibestd,
          `the second vibest update exited ${again.code}, vibestd ${vibestd} -> ${await w.serverPid()}: ${out(again)}`,
        )
      } finally {
        model.stop()
        await release.stop()
        await w.stopServer()
        await dropHerdrSession(w, `${w.herdrSession}-u11`)
      }
    },
  },
  {
    id: "U12",
    title:
      "vibest update run by this build replaces the vibestd of an older release installed with install.sh, and restarts its agents in their panes on the same sessions and conversations",
    run: async (w) => {
      for (const bin of ["pi", "herdr"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const model = holdsSlowMessageModel()
      const root = await workDir(w, "u12-install")

      try {
        const older = await olderInstall(w, root)
        const env = { PATH: `${older.bin}:${w.env().PATH}` }
        const agents = await olderAgents(w, "u12", older.link, env, model.url)

        const updated = await w.vibest(["update", "--yes"], { cwd: agents.repo, timeoutMs: 300_000 })
        const said = out(updated)
        expect(updated.code === 0, `vibest update exited ${updated.code}: ${said}`)
        expect(
          said.includes("vibestd replaced; agents kept running") &&
            said.includes("Restarting ") &&
            said.includes(agents.before.entry.id) &&
            said.includes(agents.before.sub.id),
          `unexpected: ${said}`,
        )
        await agents.restartedOnBuild((args) => w.vibest(args, { cwd: agents.repo }))
      } finally {
        model.stop()
        await w.stopServer()
        await dropHerdrSession(w, `${w.herdrSession}-u12`)
      }
    },
  },
  {
    id: "U14",
    title:
      "a download that fails installs nothing: vibest update exits 1 saying nothing was installed, the link and the versions are as they were, and vibestd keeps running",
    run: async (w) => {
      const root = await workDir(w, "u14-install")
      const install = await thisInstall(w, root)

      const release = serve(
        new Map([
          ["/version", () => new Response(`${NEWER_VERSION}\n`)],
          ["/SHA256SUMS", () => new Response(`${"0".repeat(64)}  ${archive}\n`)],
        ]),
      )

      try {
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const vibestd = await w.serverPid()
        const updated = await install.vibest(["update", "--yes"], { VIBEST_DOWNLOAD_URL: release.url })
        const said = out(updated)
        expect(
          updated.code === 1 &&
            said.includes(`vibest ${NEWER_VERSION} cannot take over`) &&
            said.includes(`Nothing was installed: vibest ${buildVersion} stays`),
          `vibest update exited ${updated.code}: ${said}`,
        )
        expect(release.asked.includes(`/${archive}`), `the archive was never asked for: ${release.asked.join(" ")}`)
        await unchanged(w, install, vibestd, said)
      } finally {
        await release.stop()
        await w.stopServer()
      }
    },
  },
  {
    id: "U15",
    title:
      "an archive whose SHA-256 is not the one SHA256SUMS lists installs nothing: vibest update exits 1 naming the checksum, the link and the versions are as they were, and vibestd keeps running; a release without SHA256SUMS is installed with one line saying it was not checked",
    run: async (w) => {
      const root = await workDir(w, "u15-install")
      const install = await thisInstall(w, root)
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)

      const routes = new Map([
        ["/version", () => new Response(`${NEWER_VERSION}\n`)],
        [`/${archive}`, () => new Response(Bun.file(newer))],
        ["/SHA256SUMS", () => new Response(`${"0".repeat(64)}  ${archive}\n`)],
      ])

      const release = serve(routes)

      try {
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const vibestd = await w.serverPid()
        const updated = await install.vibest(["update", "--yes"], { VIBEST_DOWNLOAD_URL: release.url })
        const said = out(updated)
        expect(
          updated.code === 1 &&
            /checksum|sha-?256/i.test(said) &&
            said.includes(`Nothing was installed: vibest ${buildVersion} stays`),
          `vibest update exited ${updated.code}: ${said}`,
        )
        await unchanged(w, install, vibestd, said)

        routes.delete("/SHA256SUMS")
        const unlisted = await install.vibest(["update", "--yes"], { VIBEST_DOWNLOAD_URL: release.url })
        const saidUnlisted = out(unlisted)
        expect(
          unlisted.code === 0 &&
            saidUnlisted.includes(`${release.url}/SHA256SUMS lists no SHA-256 for ${archive}`) &&
            saidUnlisted.includes(`vibest ${NEWER_VERSION} installed (was ${buildVersion})`) &&
            saidUnlisted.includes("vibestd replaced"),
          `vibest update without SHA256SUMS exited ${unlisted.code}: ${saidUnlisted}`,
        )

        expect(
          (await fs.readlink(install.link)) === path.join(install.share, "versions", NEWER_VERSION, "bin", "vibest"),
          `${install.link} does not link to ${NEWER_VERSION}: ${saidUnlisted}`,
        )
      } finally {
        await release.stop()
        await w.stopServer()
      }
    },
  },
  {
    id: "U16",
    title:
      "a new vibestd that does not start is rolled back: vibest update exits 1 saying so, the link runs this version again and this version's vibestd answers again",
    run: async (w) => {
      const root = await workDir(w, "u16-install")
      const install = await thisInstall(w, root)
      const unpacked = path.join(root, "broken-release")
      await fs.mkdir(unpacked)
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)
      const extracted = await w.run(root, ["tar", "-xzf", newer, "-C", unpacked])
      expect(extracted.code === 0, `tar: ${out(extracted)}`)
      await fs.writeFile(
        path.join(unpacked, "libexec", "vibestd"),
        "#!/bin/sh\necho 'vibestd: cannot open the catalog' >&2\nexit 1\n",
        { mode: 0o755 },
      )
      const broken = path.join(root, "broken", archive)
      await fs.mkdir(path.dirname(broken))
      const packed = await w.run(root, ["tar", "-czf", broken, "-C", unpacked, "bin", "libexec"])
      expect(packed.code === 0, `tar: ${out(packed)}`)
      const sum = await sha256(broken)

      const release = serve(
        new Map([
          ["/version", () => new Response(`${NEWER_VERSION}\n`)],
          [`/${archive}`, () => new Response(Bun.file(broken))],
          ["/SHA256SUMS", () => new Response(`${sum}  ${archive}\n`)],
        ]),
      )

      try {
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const before = await w.serverPid()
        const updated = await install.vibest(["update", "--yes"], { VIBEST_DOWNLOAD_URL: release.url })
        const said = out(updated)
        expect(
          updated.code === 1 &&
            said.includes(`vibest ${NEWER_VERSION} installed (was ${buildVersion})`) &&
            said.includes("the new one did not start") &&
            said.includes(
              `Rolled back: ${install.link} links to vibest ${buildVersion} again, and vibestd ${buildVersion}`,
            ) &&
            said.includes("runs again"),
          `vibest update exited ${updated.code}: ${said}`,
        )
        expect((await fs.readlink(install.link)) === install.linked, `${install.link} was not linked back: ${said}`)
        const version = await install.vibest(["--version"], {})
        expect(
          version.stdout.trim() === `vibest v${buildVersion}`,
          `vibest --version after the rollback: ${out(version)}`,
        )
        const status = await install.vibest(["status"], {})
        const vibestd = (JSON.parse(status.stdout) as { server: { status: string; version?: string } }).server
        expect(
          vibestd.status === "running" && vibestd.version === buildVersion,
          `vibest status after the rollback: ${out(status)}`,
        )
        const after = await w.serverPid()
        expect(after !== undefined && after !== before && alive(after), `vibestd ${before} -> ${after}`)
      } finally {
        await release.stop()
        await w.stopServer()
      }
    },
  },
  {
    id: "U17",
    title:
      "an install whose version or link directory the user cannot write is refused before anything is downloaded: vibest update exits 1 naming the directory and the command that makes it writable, and the link, the versions and vibestd stay as they were",
    run: async (w) => {
      const root = await workDir(w, "u17-install")
      const install = await thisInstall(w, root)
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)
      const sum = await sha256(newer)

      const release = serve(
        new Map([
          ["/version", () => new Response(`${NEWER_VERSION}\n`)],
          [`/${archive}`, () => new Response(Bun.file(newer))],
          ["/SHA256SUMS", () => new Response(`${sum}  ${archive}\n`)],
        ]),
      )

      const versions = path.join(install.share, "versions")

      try {
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const vibestd = await w.serverPid()

        for (const [dir, fix] of [
          [versions, `chmod -R u+w ${versions}`],
          [install.bin, `chmod u+w ${install.bin}`],
        ] as const) {
          await fs.chmod(dir, 0o555)
          const updated = await install.vibest(["update", "--yes"], { VIBEST_DOWNLOAD_URL: release.url })
          await fs.chmod(dir, 0o755)
          const said = out(updated)
          expect(
            updated.code === 1 &&
              said.includes(`${dir} is not writable by you`) &&
              said.includes(`Fix it with: ${fix}, then run vibest update again`) &&
              said.includes("Nothing was installed"),
            `vibest update with ${dir} read-only exited ${updated.code}: ${said}`,
          )
          await unchanged(w, install, vibestd, said)
        }

        expect(!release.asked.includes(`/${archive}`), `the archive was downloaded: ${release.asked.join(" ")}`)
      } finally {
        await fs.chmod(versions, 0o755)
        await fs.chmod(install.bin, 0o755)
        await release.stop()
        await w.stopServer()
      }
    },
  },
  {
    id: "U18-npm",
    title:
      "vibest installed by npm with node's own prefix updates through that npm: vibest update installs the newer release once and vibestd runs it from that install",
    run: managerUpdate("npm"),
  },
  {
    id: "U18-npm-prefix",
    title:
      "vibest installed by npm into a prefix set with npm config set prefix, which holds no npm, updates through the npm on PATH into that prefix: vibest update installs the newer release once and vibestd runs it from that install",
    run: managerUpdate("npm-prefix"),
  },
  {
    id: "U18-pnpm",
    title:
      "vibest installed by pnpm add -g updates through pnpm: vibest update installs the newer release once and vibestd runs it from that install",
    run: managerUpdate("pnpm"),
  },
  {
    id: "U18-bun",
    title:
      "vibest installed by bun add -g updates through bun: vibest update installs the newer release once and vibestd runs it from that install",
    run: managerUpdate("bun"),
  },
  {
    id: "U19",
    title:
      "two vibest update runs at once: the second waits for the first, which installs the newer release and replaces vibestd, and then says vibest is up to date",
    run: async (w) => {
      const root = await workDir(w, "u19-install")
      const install = await thisInstall(w, root)
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)
      const sum = await sha256(newer)

      const release = serve(
        new Map([
          ["/version", () => new Response(`${NEWER_VERSION}\n`)],
          [`/${archive}`, () => new Response(Bun.file(newer))],
          ["/SHA256SUMS", () => new Response(`${sum}  ${archive}\n`)],
        ]),
      )

      try {
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const env = { VIBEST_DOWNLOAD_URL: release.url }
        const first = install.vibest(["update", "--yes"], env, 300_000)
        await until("the first vibest update to ask for the release", () => release.asked.includes("/version"), 60_000)
        const second = await install.vibest(["update", "--yes"], env)
        const firstDone = await first
        expect(
          second.code === 0 &&
            out(second).includes("Waiting for another vibest update (pid ") &&
            out(second).includes(`vibest ${NEWER_VERSION} is up to date`),
          `the second vibest update exited ${second.code}: ${out(second)}`,
        )
        expect(
          firstDone.code === 0 &&
            out(firstDone).includes(`vibest ${NEWER_VERSION} installed (was ${buildVersion})`) &&
            out(firstDone).includes("vibestd replaced"),
          `the first vibest update exited ${firstDone.code}: ${out(firstDone)}`,
        )
        expect(
          (await fs.readlink(install.link)) === path.join(install.share, "versions", NEWER_VERSION, "bin", "vibest"),
          `${install.link} does not link to ${NEWER_VERSION}`,
        )
        expect(
          release.asked.filter((at) => at === `/${archive}`).length === 1,
          `the archive was downloaded more than once: ${release.asked.join(" ")}`,
        )
      } finally {
        await release.stop()
        await w.stopServer()
      }
    },
  },
  {
    id: "U20",
    title:
      "an older release installed by npm, running vibestd and Pi agents, is moved onto this build by npm install -g and then vibest update: vibestd answers with this version and the agents restart in their panes on the same sessions and conversations",
    run: async (w) => {
      if (method !== "npm" || packs === undefined)
        throw new Skip("needs the npm install and its tarballs (pnpm verify)")

      for (const bin of ["pi", "herdr", "npm"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const model = holdsSlowMessageModel()
      const prefix = path.join(await workDir(w, "u20-install"), "npm")
      const older = path.join(await releaseBuild(OLDER_VERSION), "npm")
      const link = await npmInstall(w, prefix, npmTarballs(older, OLDER_VERSION))
      const release = registry(buildVersion)

      try {
        const env = { PATH: `${path.dirname(link)}:${w.env().PATH}`, npm_config_registry: release.url }
        const agents = await olderAgents(w, "u20", link, env, model.url)
        await npmInstall(w, prefix, npmTarballs(packs, buildVersion))

        const updated = await agents.vibest(["update", "--yes"], 300_000)
        const said = out(updated)
        expect(
          updated.code === 0 &&
            said.includes(`vibest ${buildVersion} is up to date`) &&
            said.includes("vibestd replaced; agents kept running") &&
            said.includes(agents.before.entry.id) &&
            said.includes(agents.before.sub.id),
          `vibest update exited ${updated.code}: ${said}`,
        )
        await agents.restartedOnBuild()
      } finally {
        model.stop()
        await release.stop()
        await w.stopServer()
        await dropHerdrSession(w, `${w.herdrSession}-u20`)
      }
    },
  },
]

export default checks
