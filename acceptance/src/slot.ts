import { Database } from "bun:sqlite"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import * as cli from "@vibest/cli/workspace"
import { type Keys, mergeKeys } from "vibest-herdr-app-layout/merge-keys"

import { entryModel } from "../../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../../e2e/src/world/shadow.ts"

export const slotsRoot = "/tmp/dg"

const layoutBuild = path.resolve(import.meta.dirname, "../../apps/vibest-herdr-app-layout/dist")

const DISABLED_PLUGINS = [
  "-vibest.harness-claude",
  "-vibest.harness-agy",
  "-vibest.harness-opencode",
  "-vibest.runtime-herdr",
  "-vibest.runtime-rex",
]

const UNREACHABLE = "http://127.0.0.1:9"

export const until = async (what: string, ok: () => Promise<boolean>, timeoutMs = 60_000) => {
  for (const deadline = Date.now() + timeoutMs; !(await ok()); await Bun.sleep(250))
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
}

export interface Ran {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

const toolDirs = () => [
  ...new Set(
    ["hc", "pi", "grok", "herdr-app", "git", "node"].flatMap((bin) => {
      const found = Bun.which(bin)

      return found === null ? [] : [path.dirname(found)]
    }),
  ),
]

export class Slot {
  readonly root: string
  readonly work: string
  readonly baseline: string
  readonly home: string
  readonly vibestHome: string
  readonly appHome: string
  readonly pi: string
  readonly runtimeDir: string
  readonly stateDir: string
  readonly tmp: string
  readonly repos: string
  readonly hcSocket: string
  readonly appPidFile: string

  private readonly sharedGrokRuntime: string

  constructor(
    readonly name: string,
    base = slotsRoot,
  ) {
    if (!/^[a-z0-9-]{1,16}$/.test(name)) throw new Error(`a slot name is 1 to 16 of a-z, 0-9 and -: ${name}`)
    this.root = path.join(base, name)
    this.sharedGrokRuntime = path.join(base, ".grok-runtime")
    this.work = path.join(this.root, "work")
    this.baseline = path.join(this.root, "baseline")
    this.home = path.join(this.work, "home")
    this.vibestHome = path.join(this.work, "vibest")
    this.appHome = path.join(this.work, "herdr-app")
    this.pi = path.join(this.work, "pi")
    this.runtimeDir = path.join(this.work, "run")
    this.stateDir = path.join(this.work, "state")
    this.tmp = path.join(this.work, "tmp")
    this.repos = path.join(this.work, "repos")
    this.hcSocket = path.join(this.runtimeDir, "hc.sock")
    this.appPidFile = path.join(this.runtimeDir, "herdr-app.pid")
  }

  repo(name: string) {
    return path.join(this.repos, name)
  }

  env() {
    return {
      HOME: this.home,
      USER: os.userInfo().username,
      LOGNAME: os.userInfo().username,
      SHELL: "/bin/zsh",
      TERM: "xterm-256color",
      LANG: "en_US.UTF-8",
      PATH: [path.dirname(cli.binary), ...toolDirs(), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
      ZDOTDIR: this.home,
      BASH_ENV: path.join(this.home, ".bash_env"),
      HISTFILE: path.join(this.home, ".history"),
      TMPDIR: this.tmp,
      XDG_CONFIG_HOME: path.join(this.work, "config"),
      XDG_DATA_HOME: path.join(this.work, "data"),
      XDG_CACHE_HOME: path.join(this.work, "cache"),
      XDG_STATE_HOME: this.stateDir,
      XDG_RUNTIME_DIR: this.runtimeDir,
      VIBEST_HOME: this.vibestHome,
      HERDR_APP_HOME: this.appHome,
      HC_SOCKET: this.hcSocket,
      PI_CODING_AGENT_DIR: this.pi,
      GROK_DISABLE_AUTOUPDATER: "1",
      HERDR_RELEASES_URL: UNREACHABLE,
      HERDR_TELEMETRY_URL: UNREACHABLE,
      HERDR_FEEDBACK_URL: UNREACHABLE,
      npm_config_registry: UNREACHABLE,
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
      GIT_AUTHOR_NAME: "acceptance",
      GIT_AUTHOR_EMAIL: "acceptance@vibest.invalid",
      GIT_COMMITTER_NAME: "acceptance",
      GIT_COMMITTER_EMAIL: "acceptance@vibest.invalid",
      GIT_CONFIG_NOSYSTEM: "1",
    }
  }

  async run(cwd: string, argv: ReadonlyArray<string>, timeoutMs = 60_000): Promise<Ran> {
    const p = Bun.spawn([...argv], {
      cwd,
      env: this.env(),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: timeoutMs,
    })

    const [stdout, stderr, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ])

    return { code, stdout, stderr }
  }

  async ok(cwd: string, argv: ReadonlyArray<string>, timeoutMs?: number) {
    const r = await this.run(cwd, argv, timeoutMs)

    if (r.code !== 0) throw new Error(`${argv.join(" ")} exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`)

    return r.stdout
  }

  vibest(cwd: string, args: ReadonlyArray<string>, timeoutMs?: number) {
    return this.ok(cwd, [cli.binary, ...args], timeoutMs)
  }

  async json<A>(cwd: string, args: ReadonlyArray<string>) {
    const parsed: A = JSON.parse(await this.vibest(cwd, args))

    return parsed
  }

  private async writeConfig(plugins: ReadonlyArray<string>) {
    await fs.writeFile(
      path.join(this.vibestHome, "vibest.json"),
      `${JSON.stringify({ defaultHarness: "pi", defaultAgent: "coordinator", plugins }, null, 2)}\n`,
    )
  }

  async make() {
    await fs.mkdir(this.sharedGrokRuntime, { recursive: true, mode: 0o700 })

    if (await exists(this.root)) await this.remove()

    await fs.mkdir(this.root, { mode: 0o700 })

    for (const dir of [
      this.work,
      this.home,
      this.vibestHome,
      this.appHome,
      this.runtimeDir,
      this.stateDir,
      this.tmp,
      this.repos,
      path.join(this.work, "config"),
      path.join(this.work, "data"),
      path.join(this.work, "cache"),
    ])
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })

    const keepPath = `export PATH=${JSON.stringify(this.env().PATH)}\n`
    await fs.writeFile(path.join(this.home, ".zshenv"), keepPath)
    await fs.writeFile(path.join(this.home, ".zshrc"), keepPath)
    await fs.writeFile(path.join(this.home, ".bash_env"), keepPath)
    await piShadow(this.pi, "first-run", {})
    await this.writeConfig([...DISABLED_PLUGINS, "-vibest.harness-grok"])

    await fs.copyFile(path.join(layoutBuild, "keys.json"), path.join(this.work, "layout-keys.json"))

    for (const part of ["layouts", "mods", "themes"])
      await fs.cp(path.join(layoutBuild, part), path.join(this.appHome, part), { recursive: true })
    await fs.writeFile(path.join(this.appHome, "vibest.json"), `${JSON.stringify({ home: this.vibestHome })}\n`)
    await fs.writeFile(
      path.join(this.appHome, "shared.json"),
      `${JSON.stringify({ layout: "vibest", "frame.welcomed": "skipped" })}\n`,
    )
  }

  async exec(dir: string, argv: ReadonlyArray<string>) {
    const work = await fs.realpath(this.work)
    const cwd = await fs.realpath(path.resolve(work, dir))
    const inside = path.relative(work, cwd)

    if (inside.startsWith("..") || path.isAbsolute(inside))
      throw new Error(`exec runs only inside ${this.work}, not in ${cwd}`)

    const p = Bun.spawn([...argv], {
      cwd,
      env: this.env(),
      stdio: ["inherit", "inherit", "inherit"],
    })

    process.exitCode = await p.exited
  }

  async fixtureRepository(name: string, readme: string) {
    const dir = this.repo(name)
    await fs.mkdir(dir)
    await this.ok(dir, ["git", "init", "-q", "-b", "main"])
    await fs.writeFile(path.join(dir, "README.md"), readme)
    await this.ok(dir, ["git", "add", "README.md"])
    await this.ok(dir, ["git", "commit", "-q", "-m", "init"])

    return dir
  }

  async liveModel() {
    const model = entryModel()
    await piShadow(this.pi, "first-run", { fake: { baseUrl: model.url } })

    for (const name of await fs.readdir(this.repos)) await piTrust(this.pi, this.repo(name))

    return model
  }

  async start(options: { readonly app?: boolean } = {}) {
    await this.ok(this.work, ["hc", "server", "start"])
    await this.vibest(this.work, ["server", "start"])

    if (!options.app) return

    const keys = path.join(this.appHome, "keys.json")
    const firstLaunch = !(await exists(keys))

    const app = Bun.spawn(["herdr-app"], {
      cwd: this.work,
      env: this.env(),
      stdin: "ignore",
      stdout: Bun.file(path.join(this.tmp, "herdr-app.log")),
      stderr: Bun.file(path.join(this.tmp, "herdr-app.log")),
    })

    app.unref()
    await fs.writeFile(this.appPidFile, String(app.pid))

    if (!firstLaunch) return

    await until("herdr-app's default keys", () => exists(keys))
    const defaults: Keys = JSON.parse(await fs.readFile(keys, "utf8"))
    const layout: Keys = JSON.parse(await fs.readFile(path.join(this.work, "layout-keys.json"), "utf8"))
    const mods = new Set(await fs.readdir(path.join(this.appHome, "mods")))
    const merged = mergeKeys(defaults, layout, mods)
    const next = path.join(this.tmp, "keys.json")

    await fs.writeFile(next, `${JSON.stringify(merged.keys, null, 2)}\n`)
    await fs.rename(next, keys)
  }

  async stop() {
    const started = await this.startedProcesses()

    if (await exists(this.hcSocket)) await this.run(this.work, ["hc", "server", "stop"])

    if (await exists(path.join(this.vibestHome, "vibestd.json")))
      await this.run(this.work, [cli.binary, "server", "stop"])

    for (const pid of started) await endPid(pid)
    await fs.rm(this.appPidFile, { force: true })
    const others = holders(this.work)

    if (others.length > 0)
      throw new Error(
        `processes this slot did not start hold files in ${this.work}; end them, then retry:\n${others.join("\n")}`,
      )
  }

  async remove() {
    if ((await fs.lstat(this.root)).isDirectory() && (await fs.lstat(this.work)).isDirectory()) await this.stop()
    await fs.rm(this.root, { recursive: true })
  }

  async startedProcesses() {
    const recorded = async (file: string, read: (text: string) => number | undefined) =>
      read(await fs.readFile(file, "utf8").catch(() => ""))

    const roots = [
      await recorded(this.appPidFile, (text) => Number(text) || undefined),
      await recorded(path.join(this.vibestHome, "vibestd.json"), (text) => {
        try {
          return Number(JSON.parse(text).pid) || undefined
        } catch {
          return undefined
        }
      }),
      ...pidsOf(["lsof", "-t", this.hcSocket]),
    ].filter((pid) => pid !== undefined)

    return descendantsOf(roots)
  }

  async save() {
    const db = new Database(path.join(this.vibestHome, "vibest.db"))

    try {
      db.run("PRAGMA wal_checkpoint(TRUNCATE)")
    } finally {
      db.close()
    }

    for (const live of [
      path.join(this.vibestHome, "vibestd.json"),
      path.join(this.vibestHome, "vibest.sock"),
      path.join(this.stateDir, "herdr-core"),
    ])
      await fs.rm(live, { recursive: true, force: true })

    for (const dir of [this.runtimeDir, this.tmp]) {
      await fs.rm(dir, { recursive: true, force: true })
      await fs.mkdir(dir, { mode: 0o700 })
    }

    const grokHome = path.join(this.home, ".grok")
    await fs.mkdir(grokHome, { mode: 0o700 })
    await fs.symlink(this.sharedGrokRuntime, path.join(grokHome, "runtime"))
    await this.writeConfig(DISABLED_PLUGINS)
    await this.replaceTree(this.work, this.baseline)
  }

  async restore() {
    if (!(await exists(this.baseline))) throw new Error(`no baseline in ${this.baseline}: seed the slot first`)
    await this.stop()
    await this.replaceTree(this.baseline, this.work)
  }

  private async replaceTree(from: string, to: string) {
    const runtime = await fs.readlink(path.join(from, "home/.grok/runtime")).catch(() => undefined)

    if (runtime !== this.sharedGrokRuntime)
      throw new Error(`${from} does not use the shared Grok runtime: seed the slot again`)

    await fs.rm(to, { recursive: true, force: true })
    const argv = process.platform === "darwin" ? ["cp", "-cRPp", from, to] : ["cp", "-RPp", "--reflink=auto", from, to]
    const p = Bun.spawnSync(argv, { stderr: "pipe" })

    if (p.exitCode !== 0) throw new Error(`${argv.join(" ")}: ${p.stderr.toString()}`)
  }
}

const pidsOf = (argv: ReadonlyArray<string>) =>
  Bun.spawnSync([...argv], { stdout: "pipe", stderr: "ignore" })
    .stdout.toString()
    .split(/\s+/)
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 1 && pid !== process.pid)

const descendantsOf = (roots: ReadonlyArray<number>) => {
  const children = new Map<number, Array<number>>()

  for (const line of Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid="], { stdout: "pipe" })
    .stdout.toString()
    .split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)

    if (pid !== undefined && ppid !== undefined) children.set(ppid, [...(children.get(ppid) ?? []), pid])
  }

  const found = new Set<number>()

  for (const queue = [...roots]; queue.length > 0;) {
    const pid = queue.pop()!

    if (found.has(pid)) continue
    found.add(pid)
    queue.push(...(children.get(pid) ?? []))
  }

  return [...found]
}

const holders = (dir: string) =>
  pidsOf(["lsof", "-t", "+D", dir]).map((pid) => {
    const command = Bun.spawnSync(["ps", "-o", "command=", "-p", String(pid)], { stdout: "pipe" }).stdout.toString()

    return `${pid} ${command.trim()}`
  })

const exists = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  )

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

const endPid = async (pid: number) => {
  if (!alive(pid)) return
  process.kill(pid, "SIGTERM")

  for (const deadline = Date.now() + 5_000; alive(pid) && Date.now() < deadline;) await Bun.sleep(50)

  if (alive(pid)) process.kill(pid, "SIGKILL")
}
