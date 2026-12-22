import fs from "node:fs/promises"
import path from "node:path"

import { detectPlatformTarget } from "@vibest/cli/platform-target"
import { installSh } from "@vibest/cli/workspace"
import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"

import type { Check } from "../check.ts"
import { ask, heldModel, holdsSlowMessageModel, piDir } from "../fake-model.ts"
import {
  alive,
  binary,
  buildVersion,
  copyCompiled,
  expect,
  method,
  needs,
  packs,
  paneOf,
  row,
  rows,
  SESSIONS,
  Skip,
  until,
  type World,
} from "../world.ts"
import { installers, packageRegistry, runnerDir } from "../world/package-managers.ts"
import { NEWER_VERSION, OLDER_VERSION, olderRelease, releaseBuild, THIS_COMMIT } from "../world/release-build.ts"
import { dropHerdrSession, project } from "./inbox.ts"
import { childToldToContinue, CONTINUE } from "./restart.ts"

export const out = (r: { stdout: string; stderr: string }) => `${r.stdout}${r.stderr}`.replace(/\r/g, "")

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

export const workDir = async (w: World, name: string) => {
  await fs.mkdir(path.join(w.root, name), { recursive: true })

  return fs.realpath(path.join(w.root, name))
}

export const serve = (routes: Map<string, () => Response>) => {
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

export const sha256 = async (file: string) =>
  new Bun.CryptoHasher("sha256").update(await Bun.file(file).arrayBuffer()).digest("hex")

export const packThis = async (w: World, root: string) => {
  const files = path.join(root, "this-release")
  await copyCompiled(files)
  const tarball = path.join(root, archive)
  const packed = await w.run(root, ["tar", "-czf", tarball, "-C", files, "bin", "libexec"])
  expect(packed.code === 0, `tar: ${out(packed)}`)
  await fs.writeFile(path.join(root, "SHA256SUMS"), `${await sha256(tarball)}  ${archive}\n`)

  return tarball
}

export const downloadPath = (version: string, name: string) => `/releases/download/v${version}/${name}`

export const releaseRoutes = (version: string, file: string, sum: string) =>
  new Map([
    ["/releases/latest/download/version", () => new Response(`${version}\n`)],
    [
      "/releases.atom",
      () => new Response(`<link href="https://github.com/vibest-dev/vibest/releases/tag/v${version}"/>\n`),
    ],
    [downloadPath(version, "version"), () => new Response(`${version}\n`)],
    [downloadPath(version, archive), () => new Response(Bun.file(file))],
    [downloadPath(version, "SHA256SUMS"), () => new Response(`${sum}  ${archive}\n`)],
  ])

export { installSh }

export const thisInstall = async (w: World, root: string, releases?: string) => {
  const tarball = await packThis(w, root)
  const share = path.join(root, "share", "vibest")
  const bin = path.join(root, "bin")
  const source = releases === undefined ? [] : ["--releases", releases]

  const installed = await w.run(
    root,
    ["sh", "-c", 'curl -fsSL "$0" | sh -s -- "$@"', `file://${installSh}`, "--from", root, "--root", root, ...source],
    { timeoutMs: 120_000 },
  )

  expect(installed.code === 0, `install.sh of this build exited ${installed.code}: ${out(installed)}`)
  const link = path.join(bin, "vibest")
  const linked = path.join(share, "versions", buildVersion, "bin", "vibest")

  const vibest = (args: ReadonlyArray<string>, env: Record<string, string>, timeoutMs = 120_000) =>
    w.run(w.repository, [link, ...args], { env: { PATH: `${bin}:${w.env().PATH}`, ...env }, timeoutMs })

  return { link, linked, share, bin, tarball, vibest }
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

const cliPackument = (latest: string, beta: string) => {
  const tags = { latest, beta }

  const versions = Object.fromEntries(
    [...new Set([latest, beta])].map((version) => [
      version,
      {
        name: "@vibest/cli",
        version,
        dist: { shasum: "0000000000000000000000000000000000000000", tarball: "http://127.0.0.1/unused.tgz" },
      },
    ]),
  )

  return Response.json({ name: "@vibest/cli", "dist-tags": tags, versions })
}

const cliDistTags = (latest: string, beta = latest) => {
  const tags = { latest, beta }
  const packument = () => cliPackument(latest, beta)

  return [
    ["/-/package/@vibest/cli/dist-tags", () => Response.json(tags)],
    ["/@vibest%2fcli", packument],
    ["/@vibest/cli", packument],
  ] as const
}

const registry = (latest: string) => serve(new Map(cliDistTags(latest)))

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

    const updated = await vibest(["upgrade"], 300_000)
    const said = out(updated)
    expect(
      updated.code === 0 &&
        said.includes(`Installed vibest ${NEWER_VERSION} (was ${buildVersion})`) &&
        said.includes("Replaced vibestd"),
      `vibest upgrade exited ${updated.code}: ${said}`,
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
  const release = await olderRelease()
  const share = path.join(root, "share", "vibest")
  const bin = path.join(root, "bin")

  const installed = await w.run(
    root,
    [
      "sh",
      "-c",
      'curl -fsSL "$0" | sh -s -- "$@"',
      `file://${release}/github/install.sh`,
      "--from",
      path.join(release, "github"),
      "--root",
      root,
    ],
    { timeoutMs: 120_000 },
  )

  expect(
    installed.code === 0 && out(installed).includes(`vibest ${OLDER_VERSION} installed`),
    `install.sh of vibest ${OLDER_VERSION} exited ${installed.code}: ${out(installed)}`,
  )

  return { link: path.join(bin, "vibest"), share, bin }
}

const installThisOver = async (w: World, root: string, older: Awaited<ReturnType<typeof olderInstall>>) => {
  await packThis(w, root)

  const installed = await w.run(
    root,
    ["sh", "-c", 'curl -fsSL "$0" | sh -s -- "$@"', `file://${installSh}`, "--from", root, "--root", root],
    { timeoutMs: 120_000 },
  )

  expect(installed.code === 0, `install.sh of this build exited ${installed.code}: ${out(installed)}`)
  expect(
    (await fs.readlink(older.link)) === path.join(older.share, "versions", buildVersion, "bin", "vibest"),
    `${older.link} does not point at ${buildVersion}`,
  )
}

const olderAgents = async (w: World, tag: string, link: string, given: Record<string, string>, modelUrl: string) => {
  const env = { ...given, VIBEST_UPDATE_CHECK: "0" }
  const session = `${w.herdrSession}-${tag}`
  const repo = await project(w, tag)
  const agentDir = await piDir(w, `pi-${tag}`, modelUrl)
  const vibest = (args: ReadonlyArray<string>, timeoutMs = 120_000) => w.run(repo, [link, ...args], { env, timeoutMs })

  const read = (where: string, arg: string) =>
    row<{ id: string; harness_session_id: string | null; pid: number | null; version: string | null }>(
      w,
      `SELECT s.id, s.harness_session_id, s.pid, s.version FROM ${SESSIONS} s WHERE ${where}`,
      arg,
    )

  const entryRow = () =>
    read(`s.agent_type = 'coordinator' AND s.ended_at IS NULL AND s.directory LIKE ?`, `%/${path.basename(repo)}`)

  const reported = (row: ReturnType<typeof entryRow>, v: string) =>
    row?.version === v && row.harness_session_id !== null && row.pid !== null

  await w.stopServer()
  const started = await vibest(["server", "start"])
  expect(started.code === 0, `the older vibest server start exited ${started.code}: ${out(started)}`)
  await w.startEntry({
    harness: "pi",
    session,
    cwd: repo,
    env: { PI_CODING_AGENT_DIR: agentDir },
    processEnv: { ...env, PI_CODING_AGENT_DIR: agentDir },
    bin: link,
    timeoutMs: 60_000,
  })

  const ran = await w.viaEntry(
    [
      "run",
      "--runtime",
      "herdr",
      "pi",
      "--runtime-session",
      session,
      "--env",
      `PI_CODING_AGENT_DIR=${agentDir}`,
      ask("zero"),
    ],
    { cwd: repo, env, bin: link, timeoutMs: 120_000, asIs: true },
  )

  expect(ran.code === 0, `vibest run exited ${ran.code}: ${out(ran)}`)
  const sub = (JSON.parse(ran.stdout) as { sessionId: string }).sessionId
  await until(
    "both agents report the older integration and their conversations",
    () => reported(entryRow(), OLDER_VERSION) && reported(read("s.id = ?", sub), OLDER_VERSION),
    120_000,
  )
  const created = await vibest(["issue", "create", "Ship login"])
  expect(created.code === 0, `vibest issue create exited ${created.code}: ${out(created)}`)
  const issue = (JSON.parse(created.stdout) as { issueId: string }).issueId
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
    const vibestd = (JSON.parse(status.stdout) as { server: { version?: string } | null }).server
    expect(vibestd?.version === buildVersion, `vibest status after the update: ${out(status)}`)

    await childToldToContinue(w, sub, before.sub.pid!)

    for (const [name, row, now, pane] of [
      ["subagent", before.sub, () => read("s.id = ?", sub), panes.sub],
      ["root session", before.entry, entryRow, panes.entry],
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
      expect(pane !== undefined && paneOf(w, row.id) !== pane, `the ${name} is still in its old pane ${pane}`)
    }

    const listed = await run(["ls"])
    const ids = (JSON.parse(listed.stdout) as { data: Array<{ sessionId: string }> }).data.map((s) => s.sessionId)
    expect(ids.includes(before.entry.id) && ids.includes(sub), `vibest ls after the update: ${out(listed)}`)
    const issues = await run(["issue", "ls"])
    expect(
      (JSON.parse(issues.stdout) as { data: Array<{ issueId: string }> }).data.some((t) => t.issueId === issue),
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
      const r = await w.vibest(["upgrade"], { env: { PATH: cleanPath }, timeoutMs: 60_000 })
      const said = `exit ${r.code}: ${r.stdout}${r.stderr}`

      if (method === "build")
        expect(
          r.code === 0 &&
            /^This vibest \(.+\) was not installed by npm or install\.sh; nothing to install\.\n$/.test(r.stdout),
          said,
        )
      else
        expect(
          r.code === 0 && r.stdout === `Checking for a newer vibest…\nAlready up to date: vibest ${buildVersion}\n`,
          said,
        )
      const version = await w.ok(["--version"], { env: { PATH: cleanPath } })
      expect(version.trim() === `vibest v${buildVersion}`, `vibest --version after update: ${version}`)

      if (method === "build") return
      const [stable, beta] = ["0.0.0", "0.0.1-beta.0"]

      const server = serve(
        new Map([
          ...cliDistTags(stable, beta),
          ["/releases/latest/download/version", () => new Response(`${stable}\n`)],
          [
            "/releases.atom",
            () =>
              new Response(
                [beta, stable]
                  .map((v) => `<link href="https://github.com/vibest-dev/vibest/releases/tag/v${v}"/>`)
                  .join("\n"),
              ),
          ],
        ]),
      )

      try {
        const install =
          method === "curl" ? await thisInstall(w, await workDir(w, "u1-install"), `${server.url}/releases`) : undefined

        const update = async (args: ReadonlyArray<string>) => {
          const u =
            install === undefined
              ? await w.vibest(["upgrade", ...args], {
                  env: { PATH: cleanPath, npm_config_registry: server.url },
                  timeoutMs: 60_000,
                })
              : await install.vibest(["upgrade", ...args], {}, 60_000)

          return { code: u.code, said: `${u.stdout}${u.stderr}` }
        }

        const upToDate = `Already up to date: vibest ${buildVersion}`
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
        expect(
          both.code !== 0 && both.said.includes("--beta cannot be used with --stable"),
          `update --beta --stable: ${both.said}`,
        )
      } finally {
        await server.stop()
      }
    },
  },
  {
    id: "U11",
    title:
      "an older release installed with install.sh, running vibestd and Pi agents, moves onto this build by install.sh and then vibest server restart: the restart asks the older vibestd to stop with server.stop, vibestd answers with this version, the agents restart in new panes on the same sessions and conversations, sessions are still listed, and so are the issues the older release made",
    run: async (w) => {
      needs("pi", "herdr")
      const model = holdsSlowMessageModel()
      const root = await workDir(w, "u11-install")

      try {
        const older = await olderInstall(w, root)
        const env = { PATH: `${older.bin}:${w.env().PATH}` }
        const agents = await olderAgents(w, "u11", older.link, env, model.url)

        await installThisOver(w, root, older)

        const pty = [
          "python3",
          "-I",
          path.join(import.meta.dirname, "..", "terminal.py"),
          older.link,
          "server",
          "restart",
        ]

        const restarted = await w.run(agents.repo, pty, { env, stdin: "y\ny\n", timeoutMs: 180_000 })
        const said = restarted.stdout.replace(/\r/g, "")

        expect(
          restarted.code === 0 &&
            said.includes(`Replace vibestd ${OLDER_VERSION} `) &&
            said.includes("Restarting ") &&
            said.includes(agents.before.entry.id) &&
            said.includes(agents.before.sub.id),
          `vibest server restart exited ${restarted.code}: ${said}${restarted.stderr}`,
        )
        await agents.restartedOnBuild()
      } finally {
        model.stop()
        await w.stopServer()
        await dropHerdrSession(w, `${w.herdrSession}-u11`)
      }
    },
  },
  {
    id: "U12",
    title:
      "vibest upgrade run by this build replaces the vibestd of an older release installed with install.sh, once its link runs this build as an update leaves it, and restarts its agents in new panes on the same sessions and conversations",
    run: async (w) => {
      needs("pi", "herdr")
      const model = holdsSlowMessageModel()
      const root = await workDir(w, "u12-install")

      try {
        const older = await olderInstall(w, root)
        const env = { PATH: `${older.bin}:${w.env().PATH}` }
        const agents = await olderAgents(w, "u12", older.link, env, model.url)
        await installThisOver(w, root, older)

        const updated = await w.vibest(["upgrade", "--yes"], { cwd: agents.repo, timeoutMs: 300_000 })
        const said = out(updated)
        expect(updated.code === 0, `vibest upgrade exited ${updated.code}: ${said}`)
        expect(
          said.includes("Replaced vibestd; agents kept running") &&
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
    id: "U21",
    covers: ["D8"],
    title:
      "after vibest upgrade without --yes and no terminal, a Pi subagent of an older release that ends its held turn on the older integration has its execution completed with its reply (its end is not refused, nothing is lost); vibest upgrade --yes then restarts it",
    run: async (w, evidence) => {
      needs("pi", "herdr")
      const model = heldModel()
      const root = await workDir(w, "u21-install")

      try {
        const older = await olderInstall(w, root)
        const env = { PATH: `${older.bin}:${w.env().PATH}` }
        const agents = await olderAgents(w, "u21", older.link, env, model.url)
        await installThisOver(w, root, older)
        const sub = agents.before.sub.id

        const executions = () =>
          rows<{ id: number; outcome: string | null; reply: string | null }>(
            w,
            "SELECT id, outcome, reply FROM execution WHERE session_id = ? ORDER BY id",
            sub,
          )

        await until("the subagent's execution held by the model", () => model.held() > 0, 60_000)
        const kept = await w.vibest(["upgrade"], { cwd: agents.repo, timeoutMs: 300_000 })
        const said = out(kept)
        expect(
          kept.code === 0 && said.includes("Replaced vibestd; agents kept running") && !said.includes("Restarting "),
          `vibest upgrade without --yes: ${kept.code} ${said}`,
        )
        const pid = row<{ pid: number | null }>(w, `SELECT s.pid FROM ${SESSIONS} s WHERE s.id = ?`, sub)?.pid
        expect(pid === agents.before.sub.pid && alive(pid!), `the subagent was restarted: ${pid}`)

        model.release()
        await until(
          "the subagent's held execution completed with its reply",
          () => executions().some((e) => e.outcome === "completed" && (e.reply ?? "").includes("done-zero")),
          60_000,
        ).catch(async (e: Error) => {
          const log = await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(() => "")
          throw new Error(`${e.message}; executions ${JSON.stringify(executions())}\nvibestd.log:\n${log.slice(-4000)}`)
        })
        expect(
          executions().every((e) => e.outcome === "completed"),
          `an execution of the subagent did not complete: ${JSON.stringify(executions())}`,
        )

        const answered = (await (
          await fetch("http://vibestd/api/experimental/server/requests", {
            unix: path.join(w.vibestHome, "vibest.sock"),
            headers: { [PROTOCOL_HEADER]: String(PROTOCOL) },
          } as RequestInit)
        ).json()) as { data: Array<{ route: string; status: number; count: number }> }

        const ends = answered.data.filter((r) => r.route === "/api/hook/:harness/execution-end")
        expect(
          ends.some((r) => r.status === 204) && ends.every((r) => r.status === 204),
          `the execution ends were answered: ${JSON.stringify(ends)}`,
        )

        const yes = await w.vibest(["upgrade", "--yes"], { cwd: agents.repo, timeoutMs: 300_000 })
        expect(
          yes.code === 0 && out(yes).includes("Restarting ") && out(yes).includes(sub),
          `vibest upgrade --yes: ${yes.code} ${out(yes)}`,
        )
        await agents.restartedOnBuild((args) => w.vibest(args, { cwd: agents.repo }))
        await until(
          "the continue notice to the subagent settled",
          () =>
            rows<{ status: string }>(
              w,
              "SELECT status FROM inbox WHERE recipient_session_id = ? AND text LIKE ?",
              sub,
              `%${CONTINUE}%`,
            ).every((r) => r.status !== "pending"),
          30_000,
        ).catch(() => undefined)
        await fs.writeFile(
          path.join(evidence, "u21-continue.json"),
          JSON.stringify(
            {
              executions: executions(),
              continue: rows(
                w,
                "SELECT id, status FROM inbox WHERE recipient_session_id = ? AND text LIKE ?",
                sub,
                `%${CONTINUE}%`,
              ),
            },
            null,
            1,
          ),
        )
      } finally {
        model.stop()
        await w.stopServer()
        await dropHerdrSession(w, `${w.herdrSession}-u21`)
      }
    },
  },
  {
    id: "U14",
    title:
      "a download that fails installs nothing: vibest upgrade exits 1 saying nothing was installed, the link and the versions are as they were, and vibestd keeps running",
    run: async (w) => {
      const root = await workDir(w, "u14-install")
      const routes = releaseRoutes(NEWER_VERSION, path.join(root, "missing"), "0".repeat(64))
      routes.delete(downloadPath(NEWER_VERSION, archive))
      const release = serve(routes)

      try {
        const install = await thisInstall(w, root, `${release.url}/releases`)
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const vibestd = await w.serverPid()
        const updated = await install.vibest(["upgrade", "--yes"], {})
        const said = out(updated)
        expect(
          updated.code === 1 &&
            said.includes(`vibest ${NEWER_VERSION} cannot take over`) &&
            said.includes(`Nothing was installed: vibest ${buildVersion} stays`),
          `vibest upgrade exited ${updated.code}: ${said}`,
        )
        expect(
          release.asked.includes(downloadPath(NEWER_VERSION, archive)),
          `the archive was never asked for: ${release.asked.join(" ")}`,
        )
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
      "an archive whose SHA-256 is not the one SHA256SUMS lists, or a release whose SHA256SUMS is missing or lists no line for the archive, installs nothing: vibest upgrade exits 1 naming the checksum, the link and the versions are as they were, and vibestd keeps running",
    run: async (w) => {
      const root = await workDir(w, "u15-install")
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)

      const routes = releaseRoutes(NEWER_VERSION, newer, "0".repeat(64))

      const release = serve(routes)

      try {
        const install = await thisInstall(w, root, `${release.url}/releases`)
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const vibestd = await w.serverPid()
        const updated = await install.vibest(["upgrade", "--yes"], {})
        const said = out(updated)
        expect(
          updated.code === 1 &&
            /checksum|sha-?256/i.test(said) &&
            said.includes(`Nothing was installed: vibest ${buildVersion} stays`),
          `vibest upgrade exited ${updated.code}: ${said}`,
        )
        await unchanged(w, install, vibestd, said)

        for (const sums of [undefined, `${"1".repeat(64)}  other.tar.gz\n`]) {
          const sumsAt = downloadPath(NEWER_VERSION, "SHA256SUMS")

          if (sums === undefined) routes.delete(sumsAt)
          else routes.set(sumsAt, () => new Response(sums))
          const unlisted = await install.vibest(["upgrade", "--yes"], {})
          const saidUnlisted = out(unlisted)
          expect(
            unlisted.code === 1 &&
              saidUnlisted.includes(
                `${release.url}${downloadPath(NEWER_VERSION, "SHA256SUMS")} lists no SHA-256 for ${archive}, so it cannot be checked`,
              ) &&
              saidUnlisted.includes(`Nothing was installed: vibest ${buildVersion} stays`),
            `vibest upgrade with SHA256SUMS ${sums === undefined ? "missing" : "listing another archive"} exited ${unlisted.code}: ${saidUnlisted}`,
          )
          await unchanged(w, install, vibestd, saidUnlisted)
        }
      } finally {
        await release.stop()
        await w.stopServer()
      }
    },
  },
  {
    id: "U16",
    title:
      "a new vibestd that does not start is rolled back: vibest upgrade exits 1 saying so, the link runs this version again and this version's vibestd answers again",
    run: async (w) => {
      const root = await workDir(w, "u16-install")
      const unpacked = path.join(root, "broken-release")
      await fs.mkdir(unpacked)
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)
      const extracted = await w.run(root, ["tar", "-xzf", newer, "-C", unpacked])
      expect(extracted.code === 0, `tar: ${out(extracted)}`)
      await fs.writeFile(
        path.join(unpacked, "libexec", "vibestd"),
        '#!/bin/sh\nif [ "$#" -gt 0 ]; then echo "vibestd takes no arguments" >&2; exit 2; fi\necho "vibestd: cannot open the catalog" >&2\nexit 1\n',
        { mode: 0o755 },
      )
      const broken = path.join(root, "broken", archive)
      await fs.mkdir(path.dirname(broken))
      const packed = await w.run(root, ["tar", "-czf", broken, "-C", unpacked, "bin", "libexec"])
      expect(packed.code === 0, `tar: ${out(packed)}`)
      const sum = await sha256(broken)

      const release = serve(releaseRoutes(NEWER_VERSION, broken, sum))

      try {
        const install = await thisInstall(w, root, `${release.url}/releases`)
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const before = await w.serverPid()
        const updated = await install.vibest(["upgrade", "--yes"], {})
        const said = out(updated)
        expect(
          updated.code === 1 &&
            said.includes(`Installed vibest ${NEWER_VERSION} (was ${buildVersion})`) &&
            said.includes("the new one did not start") &&
            said.includes(
              `Rolled back: ${install.link} links to vibest ${buildVersion} again, and vibestd ${buildVersion}`,
            ) &&
            said.includes("runs again"),
          `vibest upgrade exited ${updated.code}: ${said}`,
        )
        expect((await fs.readlink(install.link)) === install.linked, `${install.link} was not linked back: ${said}`)
        const version = await install.vibest(["--version"], {})
        expect(
          version.stdout.trim() === `vibest v${buildVersion}`,
          `vibest --version after the rollback: ${out(version)}`,
        )
        const status = await install.vibest(["status"], {})
        const vibestd = (JSON.parse(status.stdout) as { server: { version?: string } | null }).server
        expect(vibestd?.version === buildVersion, `vibest status after the rollback: ${out(status)}`)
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
      "an install whose version or link directory the user cannot write is refused before anything is downloaded: vibest upgrade exits 1 naming the directory and the command that makes it writable, and the link, the versions and vibestd stay as they were",
    run: async (w) => {
      const root = await workDir(w, "u17-install")
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)
      const sum = await sha256(newer)

      const release = serve(releaseRoutes(NEWER_VERSION, newer, sum))
      const install = await thisInstall(w, root, `${release.url}/releases`)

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
          const updated = await install.vibest(["upgrade", "--yes"], {})
          await fs.chmod(dir, 0o755)
          const said = out(updated)
          expect(
            updated.code === 1 &&
              said.includes(`${dir} is not writable by you`) &&
              said.includes(`Fix it with: ${fix}, then run vibest upgrade again`) &&
              said.includes(
                `install vibest again where you can write: curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v${NEWER_VERSION}/install.sh | sh.`,
              ) &&
              said.includes("Nothing was installed"),
            `vibest upgrade with ${dir} read-only exited ${updated.code}: ${said}`,
          )
          await unchanged(w, install, vibestd, said)
        }

        expect(
          !release.asked.includes(downloadPath(NEWER_VERSION, archive)),
          `the archive was downloaded: ${release.asked.join(" ")}`,
        )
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
    covers: ["D9"],
    title:
      "vibest installed by npm with node's own prefix updates through that npm: vibest upgrade, without --yes and with no terminal to answer on, installs the newer release from the registry once without asking and vibestd runs it from that install",
    run: managerUpdate("npm"),
  },
  {
    id: "U18-npm-prefix",
    title:
      "vibest installed by npm into a prefix set with npm config set prefix, which holds no npm, updates through the npm on PATH into that prefix: vibest upgrade installs the newer release once and vibestd runs it from that install",
    run: managerUpdate("npm-prefix"),
  },
  {
    id: "U18-pnpm",
    title:
      "vibest installed by pnpm add -g updates through pnpm: vibest upgrade installs the newer release once and vibestd runs it from that install",
    run: managerUpdate("pnpm"),
  },
  {
    id: "U18-bun",
    title:
      "vibest installed by bun add -g updates through bun: vibest upgrade installs the newer release once and vibestd runs it from that install",
    run: managerUpdate("bun"),
  },
  {
    id: "U19",
    title:
      "two vibest upgrade runs at once: the second waits for the first, which installs the newer release and replaces vibestd, and then says vibest is up to date",
    run: async (w) => {
      const root = await workDir(w, "u19-install")
      const newer = path.join(await releaseBuild(NEWER_VERSION, THIS_COMMIT), "github", archive)
      const sum = await sha256(newer)

      const release = serve(releaseRoutes(NEWER_VERSION, newer, sum))

      try {
        const install = await thisInstall(w, root, `${release.url}/releases`)
        const started = await install.vibest(["server", "start"], {})
        expect(started.code === 0, `vibest server start exited ${started.code}: ${out(started)}`)
        const first = install.vibest(["upgrade", "--yes"], {}, 300_000)
        const lock = path.join(w.vibestHome, "update.lock")
        await until(
          "the first vibest upgrade to hold the upgrade lock",
          async () => (await fs.readFile(lock, "utf8").catch(() => "")) !== "",
          60_000,
        )
        const second = await install.vibest(["upgrade", "--yes"], {})
        const firstDone = await first
        expect(
          second.code === 0 &&
            out(second).includes("Waiting for another vibest upgrade (pid ") &&
            out(second).includes(`Already up to date: vibest ${NEWER_VERSION}`),
          `the second vibest upgrade exited ${second.code}: ${out(second)}`,
        )
        expect(
          firstDone.code === 0 &&
            out(firstDone).includes(`Installed vibest ${NEWER_VERSION} (was ${buildVersion})`) &&
            out(firstDone).includes("Replaced vibestd"),
          `the first vibest upgrade exited ${firstDone.code}: ${out(firstDone)}`,
        )
        expect(
          (await fs.readlink(install.link)) === path.join(install.share, "versions", NEWER_VERSION, "bin", "vibest"),
          `${install.link} does not link to ${NEWER_VERSION}`,
        )
        expect(
          release.asked.filter((at) => at === downloadPath(NEWER_VERSION, archive)).length === 1,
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
      "an older release installed by npm, running vibestd and Pi agents, is moved onto this build by npm install -g and then vibest upgrade: vibestd answers with this version and the agents restart in new panes on the same sessions and conversations",
    run: async (w) => {
      if (method !== "npm" || packs === undefined)
        throw new Skip("needs the npm install and its tarballs (pnpm verify)")

      needs("pi", "herdr", "npm")
      const model = holdsSlowMessageModel()
      const prefix = path.join(await workDir(w, "u20-install"), "npm")
      const older = path.join(await olderRelease(), "npm")
      const link = await npmInstall(w, prefix, npmTarballs(older, OLDER_VERSION))
      const release = registry(buildVersion)

      try {
        const env = { PATH: `${path.dirname(link)}:${w.env().PATH}`, npm_config_registry: release.url }
        const agents = await olderAgents(w, "u20", link, env, model.url)
        await npmInstall(w, prefix, npmTarballs(packs, buildVersion))

        const updated = await agents.vibest(["upgrade", "--yes"], 300_000)
        const said = out(updated)
        expect(
          updated.code === 0 &&
            said.includes(`Already up to date: vibest ${buildVersion}`) &&
            said.includes("Replaced vibestd; agents kept running") &&
            said.includes(agents.before.entry.id) &&
            said.includes(agents.before.sub.id),
          `vibest upgrade exited ${updated.code}: ${said}`,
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

export default { source: import.meta.filename, checks }
