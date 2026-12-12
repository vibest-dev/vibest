import fs from "node:fs/promises"
import path from "node:path"

import pkg from "../../../packages/cli/package.json" with { type: "json" }
import { GENERATION } from "../../../packages/protocol/src/protocol.ts"
import type { Check } from "../check.ts"
import { ask } from "../fake-model.ts"
import { alive, binary, buildVersion, expect, packs, Skip, until, type World } from "../world.ts"
import { installers, packageRegistry } from "../world/package-managers.ts"
import { buildPackagedVibest } from "../world/packaged.ts"
import { OLDER_VERSION, olderRelease } from "../world/release-build.ts"
import { fakeSsh, sh } from "./fake-ssh.ts"
import { recordedVibestd, setup, stopVibestd, type Setup } from "./machines.ts"
import { downloadPath, installSh, releaseRoutes, serve, sha256, thisInstall, workDir } from "./update.ts"

const git = async (w: World, cwd: string, ...args: ReadonlyArray<string>) => {
  const r = await w.run(cwd, ["git", ...args])
  expect(r.code === 0, `git ${args.join(" ")} in ${cwd}: ${r.stderr}`)

  return r.stdout.trim()
}

const ADMIN = "https://example.com/o/admin"

const twoRepositories = async (w: World) => {
  const combo = path.join(w.root, "combo")
  const shop = path.join(combo, "shop")
  const admin = path.join(combo, "admin")
  await fs.mkdir(combo, { recursive: true })
  await git(w, w.root, "clone", "-q", w.origin, shop)
  await git(w, shop, "remote", "set-url", "origin", "git@gh-shop:o/shop.git")
  await git(w, combo, "init", "-q", "-b", "main", admin)
  await fs.writeFile(path.join(admin, "README.md"), "# admin\n")
  await git(w, admin, "add", ".")
  await git(w, admin, "commit", "-q", "-m", "init")
  await git(w, admin, "remote", "add", "origin", ADMIN)

  return { combo, shop, admin }
}

const withoutVibests = async (pathEnv: string) =>
  (
    await Promise.all(
      pathEnv
        .split(":")
        .filter(Boolean)
        .map((dir) =>
          fs.access(path.join(dir, "vibest")).then(
            () => [],
            () => [dir],
          ),
        ),
    )
  )
    .flat()
    .join(":")

const VERSION_LITERAL = `"${pkg.version}"`

const sameLength = (core: string, fill: string) => {
  const room = pkg.version.length - core.length - 1
  expect(room !== 0, `no version of ${pkg.version}'s length starts with ${core}`)

  return room < 0 ? core : `${core}-${fill.repeat(room)}`
}

const OLDER = sameLength("0.0.0", "a")
const NEWER = sameLength("9.9.9", "z")

const otherRelease = async (w: World, version: string) =>
  buildPackagedVibest(w, path.join(w.root, `release-${version}-${crypto.randomUUID().slice(0, 8)}`), {
    patchServer: (bytes) => {
      const from = `GENERATION = ${GENERATION};`
      const at = bytes.indexOf(from)
      expect(at >= 0 && bytes.indexOf(from, at + 1) < 0, `cannot find ${from} in vibestd`)
      bytes.write(`GENERATION = ${String(GENERATION - 1).padEnd(String(GENERATION).length, " ")};`, at)

      for (let i = bytes.indexOf(VERSION_LITERAL); i >= 0; i = bytes.indexOf(VERSION_LITERAL, i + 1))
        bytes.write(`"${version}"`, i)
    },
    patchCli: (bytes) => {
      const at = bytes.indexOf(pkg.version)
      expect(at >= 0, `cannot find ${pkg.version} in vibest`)

      for (let i = at; i >= 0; i = bytes.indexOf(pkg.version, i + 1)) bytes.write(version, i)
    },
  })

const checks: ReadonlyArray<Check> = [
  {
    id: "M11",
    title:
      "a project of two repositories: B lacking one of them refuses naming it and vibest project add; B lacking A's commit refuses naming the checkout and the commit (each run fails with B's reason and nothing is written on A or started on B); once B has both, the session on B runs in one worktree holding A's two folder names, each detached at A's commit",
    run: async (w) => {
      let s: Setup | undefined

      try {
        const a = await twoRepositories(w)
        s = await setup(w, { aProject: a.combo })
        await s.okA(["machine", "add", "mb", "b-host"])
        await s.refusedByB("mlack", `has no checkout of ${ADMIN}`, "vibest project add")

        const work = path.join(s.b, "work")
        await fs.mkdir(work)
        await git(w, w.root, "clone", "-q", w.origin, path.join(work, "store"))
        await git(w, path.join(work, "store"), "remote", "set-url", "origin", "https://example.com/o/shop")
        await git(w, w.root, "clone", "-q", a.admin, path.join(work, "backoffice"))
        await git(w, path.join(work, "backoffice"), "remote", "set-url", "origin", ADMIN)
        const added = await s.onB(["project", "add"], work)
        expect(added.code === 0, `B: vibest project add in ${work}: ${added.stderr}${added.stdout}`)

        await fs.writeFile(path.join(a.admin, "local.txt"), "only on A\n")
        await git(w, a.admin, "add", ".")
        await git(w, a.admin, "commit", "-q", "-m", "local")
        const commit = await git(w, a.admin, "rev-parse", "HEAD")
        await s.refusedByB("mcommit", `backoffice does not have ${commit}`, "push it and fetch it there")

        await git(w, path.join(work, "backoffice"), "fetch", "-q", a.admin, "main")
        const id8 = await s.run("mtworepos")
        await until("the message on A", () => s!.notices(id8, "mtworepos") === 1, 120_000)

        const inCombo = async (args: ReadonlyArray<string>) => {
          const r = await w.run(a.combo, [binary, ...args], { env: s!.aEnv })
          expect(r.code === 0, `A: vibest ${args.join(" ")} in ${a.combo}: ${r.stderr}${r.stdout}`)

          return r.stdout
        }

        const got = (JSON.parse(await inCombo(["result", id8])) as { session: { directory: string } }).session
        const folders = (await fs.readdir(got.directory)).filter((name) => !name.startsWith(".")).sort()
        expect(folders.join() === "admin,shop", `B's worktree ${got.directory} holds ${folders.join()}`)

        for (const [folder, at] of [
          ["shop", a.shop],
          ["admin", a.admin],
        ] as const) {
          const there = path.join(got.directory, folder)
          const head = await git(w, there, "rev-parse", "HEAD")
          const branch = await w.run(there, ["git", "symbolic-ref", "-q", "HEAD"])
          expect(
            head === (await git(w, at, "rev-parse", "HEAD")) && branch.code !== 0,
            `${there}: HEAD ${head}, branch ${branch.stdout}`,
          )
        }

        await inCombo(["archive", id8])
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M12",
    title:
      "a B on another release: A shows it needs_upgrade naming the side to update (this machine when B is newer, vibest machine upgrade mb when B is older), run --machine fails with that note and B starts nothing, and once B runs this release A connects again by itself",
    run: async (w) => {
      let s: Setup | undefined

      try {
        const [newerBin, olderBin] = await Promise.all([otherRelease(w, NEWER), otherRelease(w, OLDER)])
        const installed = path.join(w.root, "b-bin", "vibest")

        const install = async (bin: string) => {
          await fs.writeFile(`${installed}.next`, `#!/bin/sh\nexec ${sh(bin)} "$@"\n`, { mode: 0o755 })
          await fs.rename(`${installed}.next`, installed)
        }

        await fs.mkdir(path.dirname(installed), { recursive: true })
        await install(binary)
        s = await setup(w, { bBinary: installed })
        await s.okA(["machine", "add", "mb", "b-host"])

        const mb = async () =>
          (JSON.parse(await s!.okA(["machine", "ls"])) as { data: Array<{ status: string; why?: string }> }).data[0]

        const bRuns = async (bin: string) => {
          await install(bin)
          await stopVibestd(s!.bEnv.VIBEST_HOME)
        }

        const shown = (advice: string) =>
          until(
            `mb needs_upgrade advising ${advice}`,
            async () => {
              const now = await mb()

              return now?.status === "needs_upgrade" && now.why?.includes(advice) === true
            },
            60_000,
          )

        await bRuns(newerBin)
        await shown("update this machine")

        await bRuns(olderBin)
        await shown("run vibest machine upgrade mb")

        const ran = await w.viaEntry(["run", "--machine", "mb", "--harness", "pi", "--", "mold"], {
          env: s.aEnv,
          asIs: true,
        })

        expect(
          ran.code !== 0 && ran.stderr.includes("run vibest machine upgrade mb"),
          `run --machine to an older mb: ${ran.code} ${ran.stdout}${ran.stderr}`,
        )
        const none = s.bDb<{ n: number }>("SELECT count(*) AS n FROM session")?.n
        expect(none === 0, `B has ${none} sessions`)

        await bRuns(binary)
        await until("mb connected again", async () => (await mb())?.status === "connected", 150_000)
        const after = s.bDb<{ n: number }>("SELECT count(*) AS n FROM session")?.n
        expect(after === 0, `B started ${after} sessions for the refused run`)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M21",
    title:
      "updating B from A: machine add to a B on an older vibest fails without a terminal naming --install and records nothing; add --install installs this release there through its install.sh, replaces B's vibestd and adds B connected; once B runs the older vibest again, a version with no published release is refused and changes nothing on B, and machine upgrade mb brings B back to this version with machine ls showing it connected when the command returns; machine upgrade refuses and changes nothing when B runs a newer vibest, its version cannot be read, B has two vibest installs on PATH, or B's one vibest is neither install.sh's nor a package manager's",
    run: async (w) => {
      let s: Setup | undefined
      let release: ReturnType<typeof serve> | undefined

      try {
        const [olderBin, newerBin] = await Promise.all([otherRelease(w, OLDER), otherRelease(w, NEWER)])
        const routes = new Map<string, () => Response>()
        release = serve(routes)
        const root = await workDir(w, "m21")
        const installA = await thisInstall(w, root, `${release.url}/releases`)
        const published = releaseRoutes(buildVersion, installA.tarball, await sha256(installA.tarball))
        published.set(downloadPath(buildVersion, "install.sh"), () => new Response(Bun.file(installSh)))

        for (const [at, route] of published) routes.set(at, route)
        s = await setup(w, { aServerBinary: installA.link })
        const share = path.join(s.b, ".local", "share", "vibest")
        const binB = path.join(s.b, ".local", "bin")
        const link = path.join(binB, "vibest")
        const home = s.bEnv.VIBEST_HOME
        const spare = path.join(s.b, "spare")
        await fs.mkdir(binB, { recursive: true })
        await fs.mkdir(spare)
        const bEnv = { ...s.bEnv, HOME: s.b, PATH: `${binB}:${spare}:${await withoutVibests(s.bEnv.PATH)}` }

        const exports = Object.entries(bEnv)
          .flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${sh(v)}`]))
          .join(" ")

        await fs.writeFile(
          path.join(w.root, "bin", "ssh"),
          fakeSsh(w.root, exports, path.join(w.root, "empty-zdotdir")),
          {
            mode: 0o755,
          },
        )

        const runsOlder = async () => {
          await stopVibestd(home)
          await fs.rm(link, { force: true })
          await fs.symlink(olderBin, link)
        }

        const vibestdOnB = async () => (JSON.parse(await recordedVibestd(home)) as { pid: number }).pid

        const onA = (args: ReadonlyArray<string>) =>
          w.run(w.repository, [installA.link, ...args], { env: s!.aEnv, timeoutMs: 180_000 })

        const listed = async () =>
          (
            JSON.parse((await onA(["machine", "ls"])).stdout) as {
              data: Array<{ name: string; status: string; version?: string }>
            }
          ).data

        const thisOnB = path.join(share, "versions", buildVersion, "bin", "vibest")

        await runsOlder()
        const started = await w.run(s.b, [link, "server", "start"], { env: bEnv })
        expect(started.code === 0, `B: older vibest server start: ${started.stderr}${started.stdout}`)
        const older = await vibestdOnB()

        const refused = await onA(["machine", "add", "mb", "b-host"])
        expect(
          refused.code !== 0 &&
            refused.stderr.includes(`runs vibest ${OLDER}, older than this vibest ${buildVersion}`) &&
            refused.stderr.includes("vibest machine add mb b-host --install"),
          `machine add to an older B: ${refused.code} ${refused.stderr}${refused.stdout}`,
        )
        expect((await listed()).length === 0, "a refused add was recorded")

        const added = await onA(["machine", "add", "mb", "b-host", "--install"])
        expect(
          added.code === 0 && added.stdout.includes(`vibest ${buildVersion}; connected`),
          `machine add --install: ${added.code} ${added.stderr}${added.stdout}`,
        )
        expect((await fs.readlink(link)) === thisOnB, `${link} links ${await fs.readlink(link)}`)
        const replaced = await vibestdOnB()
        expect(replaced !== older && alive(replaced) && !alive(older), `B's vibestd ${older} -> ${replaced}`)
        const first = (await listed())[0]
        expect(first?.status === "connected" && first.version === buildVersion, `after add: ${JSON.stringify(first)}`)

        await runsOlder()
        await until("mb needs_upgrade", async () => (await listed())[0]?.status === "needs_upgrade", 60_000)

        routes.clear()

        try {
          const dev = await onA(["machine", "upgrade", "mb"])
          expect(
            dev.code !== 0 && dev.stderr.includes(`vibest ${buildVersion} has no published release`),
            `machine upgrade without a release: ${dev.code} ${dev.stderr}${dev.stdout}`,
          )
          expect((await fs.readlink(link)) === olderBin, "machine upgrade without a release changed B's link")
        } finally {
          for (const [at, route] of published) routes.set(at, route)
        }

        const updated = await onA(["machine", "upgrade", "mb"])
        expect(
          updated.code === 0 && updated.stdout.includes(`mb now runs vibest ${buildVersion}; connected`),
          `machine upgrade: ${updated.code} ${updated.stderr}${updated.stdout}`,
        )
        const now = (await listed())[0]
        expect(now?.status === "connected" && now.version === buildVersion, `after update: ${JSON.stringify(now)}`)
        expect((await fs.readlink(link)) === thisOnB, `${link} links ${await fs.readlink(link)}`)

        const unreadable = path.join(root, "vibest-unreadable")
        await fs.writeFile(unreadable, "#!/bin/sh\nexit 1\n", { mode: 0o755 })

        for (const [bin, says] of [
          [newerBin, `mb runs vibest ${NEWER}, newer than this vibest ${buildVersion}`],
          [unreadable, "cannot read the vibest version on b-host"],
        ] as const) {
          await fs.rm(link, { force: true })
          await fs.symlink(bin, link)
          const kept = await onA(["machine", "upgrade", "mb"])
          expect(
            kept.code !== 0 && kept.stderr.includes(says) && kept.stderr.includes("Nothing was changed there"),
            `machine upgrade to ${bin}: ${kept.code} ${kept.stderr}${kept.stdout}`,
          )
          expect((await fs.readlink(link)) === bin, `machine upgrade replaced ${bin} on B`)
        }

        await runsOlder()
        const second = path.join(spare, "vibest")
        await fs.symlink(newerBin, second)
        const two = await onA(["machine", "upgrade", "mb"])
        expect(
          two.code !== 0 &&
            two.stderr.includes("b-host has 2 vibest installs on PATH") &&
            two.stderr.includes(`rm ${link}`) &&
            two.stderr.includes(`rm ${second}`) &&
            two.stderr.includes("Nothing was changed there"),
          `machine upgrade to a B with two installs: ${two.code} ${two.stderr}${two.stdout}`,
        )
        expect((await fs.readlink(link)) === olderBin, "machine upgrade changed B's link beside a second install")

        await fs.rm(link)
        await fs.rm(second)
        await fs.symlink(olderBin, second)
        const elsewhere = await onA(["machine", "upgrade", "mb"])
        expect(
          elsewhere.code !== 0 &&
            elsewhere.stderr.includes(`vibest on b-host (${second})`) &&
            elsewhere.stderr.includes("would leave a second vibest beside it") &&
            elsewhere.stderr.includes("Nothing was changed there"),
          `machine upgrade to a vibest outside install.sh's place: ${elsewhere.code} ${elsewhere.stderr}${elsewhere.stdout}`,
        )
        expect(
          await fs.lstat(link).then(
            () => false,
            () => true,
          ),
          `machine upgrade installed ${link} beside ${second}`,
        )

        const agent = await w.run(w.repository, [binary, "machine", "upgrade", "mb"], {
          env: { ...s.aEnv, VIBEST_SESSION_ID: crypto.randomUUID() },
        })

        expect(
          agent.code !== 0 && /agent may not run|only the user/.test(agent.stderr),
          `agent ran machine upgrade: ${agent.stderr}`,
        )
      } finally {
        release?.stop()
        await s?.stop()
      }
    },
  },
  {
    id: "M21-bun",
    title:
      "a B whose one vibest bun installed, at an older release, is upgraded the way it was installed: machine add --install from A has B's bun install this version from B's registry, saying so, the vibest on B's PATH reports this version, nothing is installed in B's ~/.local, and B is added connected on this version",
    run: async (w) => {
      if (packs === undefined) throw new Skip("needs this build's npm tarballs (pnpm verify)")
      let s: Setup | undefined
      let release: ReturnType<typeof serve> | undefined
      let registry: Awaited<ReturnType<typeof packageRegistry>> | undefined

      try {
        registry = await packageRegistry([path.join(await olderRelease(), "npm"), packs], buildVersion)
        const routes = new Map<string, () => Response>()
        release = serve(routes)
        const root = await workDir(w, "m21-bun")
        const installA = await thisInstall(w, root, `${release.url}/releases`)

        for (const [at, route] of releaseRoutes(buildVersion, installA.tarball, await sha256(installA.tarball)))
          routes.set(at, route)
        s = await setup(w, { aServerBinary: installA.link })
        await stopVibestd(s.bEnv.VIBEST_HOME)
        const bun = await installers.bun(w, await workDir(w, "m21-bun-b"), registry.url, OLDER_VERSION)
        await fs.symlink(process.execPath, path.join(path.dirname(bun.link), "bun"))

        const bEnv = {
          ...s.bEnv,
          ...bun.env,
          HOME: s.b,
          PATH: `${path.dirname(bun.link)}:${await withoutVibests(s.bEnv.PATH)}`,
        }

        const exports = Object.entries(bEnv)
          .flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${sh(v)}`]))
          .join(" ")

        await fs.writeFile(
          path.join(w.root, "bin", "ssh"),
          fakeSsh(w.root, exports, path.join(w.root, "empty-zdotdir")),
          { mode: 0o755 },
        )

        const versionOnB = async () => (await w.run(s!.b, [bun.link, "--version"], { env: bEnv })).stdout.trim()
        expect((await versionOnB()) === `vibest v${OLDER_VERSION}`, `B's bun install runs ${await versionOnB()}`)

        const added = await w.run(w.repository, [installA.link, "machine", "add", "mb", "b-host", "--install"], {
          env: s.aEnv,
          timeoutMs: 300_000,
        })

        expect(
          added.code === 0 &&
            added.stdout.includes(`vibest ${buildVersion}; connected`) &&
            added.stderr.includes("is a package-manager install") &&
            added.stderr.includes(`bun add -g @vibest/cli@${buildVersion}`),
          `machine add --install to a bun install: ${added.code} ${added.stderr}${added.stdout}`,
        )
        expect((await versionOnB()) === `vibest v${buildVersion}`, `B's bun install runs ${await versionOnB()}`)

        const localNames = await fs.readdir(path.join(s.b, ".local"), { recursive: true }).then(
          (found) => found.map(String),
          () => [],
        )

        expect(
          !localNames.some((name) => name === "bin/vibest" || name.startsWith("share/vibest")),
          `machine add --install put an install.sh vibest beside B's bun install (${localNames.join(", ") || "none"})`,
        )

        const listed = JSON.parse(
          (await w.run(w.repository, [installA.link, "machine", "ls"], { env: s.aEnv })).stdout,
        ) as { data: Array<{ status: string; version?: string }> }

        expect(
          listed.data[0]?.status === "connected" && listed.data[0].version === buildVersion,
          `after add: ${JSON.stringify(listed.data)}`,
        )
      } finally {
        await registry?.stop()
        release?.stop()
        await s?.stop()
      }
    },
  },
  {
    id: "M13",
    title:
      "B with two projects of A's repository: B refuses run --machine listing both with their ids and folders and saying to pass --project, and the run fails with nothing written on A; --project with the second's folder name runs there",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        const second = path.join(s.b, "shop-two")
        await git(w, w.root, "clone", "-q", w.origin, second)
        await git(w, second, "remote", "set-url", "origin", "https://example.com/o/shop")
        const added = await s.onB(["project", "add"], second)
        expect(added.code === 0, `B: vibest project add in ${second}: ${added.stderr}${added.stdout}`)
        const secondId = (JSON.parse(added.stdout) as { projectId: string }).projectId
        await s.okA(["machine", "add", "mb", "b-host"])
        await s.refusedByB("mtwo", "has several projects for", `${secondId} (`, "shop-two)", "pass --project")

        const chosen = JSON.parse(
          await w.okViaEntry(
            ["run", "--machine", "mb", "--project", "shop-two", "--harness", "pi", "--", ask("mchosen")],
            {
              env: s.aEnv,
              asIs: true,
            },
          ),
        ) as { sessionId: string; machine?: string }

        expect(chosen.machine === "mb", `run --machine --project: ${JSON.stringify(chosen)}`)
        const id8 = chosen.sessionId

        await until("the message on A", () => s!.notices(id8, "mchosen") === 1, 120_000)
        const got = (JSON.parse(await s.okA(["result", id8])) as { session: { directory: string } }).session
        const common = await git(w, got.directory, "rev-parse", "--path-format=absolute", "--git-common-dir")
        expect(
          common === path.join(await fs.realpath(second), ".git"),
          `the session on B runs in ${got.directory} of ${common}`,
        )
        await s.okA(["archive", id8])
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M14",
    title:
      "vibest project clone --machine clones a repository served over git:// into the --directory folder on B, prints git's progress and the new project of B; a second clone into the same folder, asked by an agent, is refused as not empty; without --machine it clones here into --directory",
    run: async (w) => {
      let s: Setup | undefined
      let daemon: ReturnType<typeof Bun.spawn> | undefined

      try {
        s = await setup(w)
        const served = path.join(w.root, "served")
        await fs.mkdir(served)
        await git(w, w.root, "clone", "-q", "--bare", w.origin, path.join(served, "tools.git"))
        const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
        const port = probe.port
        probe.stop(true)
        daemon = Bun.spawn(
          [
            "git",
            "daemon",
            "--reuseaddr",
            "--export-all",
            `--base-path=${served}`,
            "--listen=127.0.0.1",
            `--port=${port}`,
            served,
          ],
          { stdout: "ignore", stderr: "ignore" },
        )
        const url = `git://127.0.0.1:${port}/tools.git`
        await until(
          "git daemon serves",
          async () => (await w.run(w.root, ["git", "ls-remote", url])).code === 0,
          15_000,
        )

        const clones = path.join(s.b, "clones")
        const target = path.join(clones, "tools")
        await s.okA(["machine", "add", "mb", "b-host"])

        const cloned = await s.onA(["project", "clone", url, "--machine", "mb", "--directory", target])

        expect(cloned.code === 0, `project clone --machine mb: ${cloned.stderr}${cloned.stdout}`)
        const added = JSON.parse(cloned.stdout) as { projectId: string; directory: string }
        const there = path.join(await fs.realpath(clones), "tools")
        expect(
          added.directory === there && cloned.stderr.includes(`cloning ${url}`),
          `project clone printed ${cloned.stdout} and ${cloned.stderr}`,
        )
        const recorded = s.bDb<{ directory: string }>("SELECT directory FROM project WHERE id = ?", added.projectId)
        expect(recorded?.directory === there, `B's project row: ${JSON.stringify(recorded)}`)
        expect(
          (await git(w, there, "rev-parse", "HEAD")) === (await git(w, w.repository, "rev-parse", "origin/main")),
          "B's clone is at the default branch",
        )

        const again = await w.viaEntry(["project", "clone", url, "--machine", "mb", "--directory", target], {
          env: s.aEnv,
          asIs: true,
        })

        expect(again.code !== 0 && again.stderr.includes(`${target} is not empty`), `second clone: ${again.stderr}`)

        const here = path.join(w.root, "here-tools")
        const local = await s.onA(["project", "clone", url, "--directory", here])
        expect(local.code === 0, `project clone --directory: ${local.stderr}${local.stdout}`)
        expect(
          (JSON.parse(local.stdout) as { directory: string }).directory === (await fs.realpath(here)),
          `local clone: ${local.stdout}`,
        )
      } finally {
        daemon?.kill()
        await s?.stop()
      }
    },
  },
]

export default checks
