import fs from "node:fs"
import fsPromises from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { detectPlatformTarget } from "@vibest/cli/platform-target"
import { Predicate, type Schema } from "effect"

import { alive, commandOf, note, startedAt, startedMs } from "../../tools/reap.ts"
import { entryModel, entryRunMessage, nextEntryRun } from "./fake-model.ts"
import { removeStoppedSession, userConfigHome, sessionNamesForWorld, worldTmpBase } from "./runner/cleanup.ts"
import { vibestd } from "./world-http.ts"
import { entrySessionId, foreignTerminalsIn, herdrPane, readDb, SESSIONS } from "./world/db.ts"
import { copyEvidence, privateValues, redactor } from "./world/redact.ts"
import { claudeShadow, piShadow, type Profile } from "./world/shadow.ts"
import {
  endHerdrSocket,
  endWorldProcesses,
  endVibestd,
  herdrServers,
  recordedVibestd,
  stopHcSocketsUnder,
  stopRecordedServer,
  stopSocketsUnder,
} from "./world/teardown.ts"
import { configWithoutHc, keptForAModel } from "./world/user-env.ts"

export const checkout = path.resolve(import.meta.dirname, "../..")

export const method = (process.env.VIBEST_E2E_METHOD ?? "build") as "build" | "npm" | "curl"
const install = process.env.VIBEST_E2E_INSTALL ?? ""
export const packs = process.env.VIBEST_E2E_PACKS

const target = () => {
  if (method === "npm") {
    const modules = path.join(install, "node_modules")
    const pkg = path.join(modules, "@vibest", `cli-${detectPlatformTarget()}`)

    return {
      binary: path.join(modules, ".bin/vibest"),
      compiled: path.join(pkg, "bin/vibest"),
      compiledCli: path.join(pkg, "libexec/vibestd"),
      harnesses: path.join(install, "e2e-harnesses"),
    }
  }

  if (method === "curl") {
    const version = path.join(
      install,
      "share/vibest/versions",
      fs.readFileSync(path.join(install, "share/vibest/current"), "utf8").trim(),
    )

    return {
      binary: path.join(install, "bin/vibest"),
      compiled: path.join(version, "bin/vibest"),
      compiledCli: path.join(version, "libexec/vibestd"),
      harnesses: path.join(install, "e2e-harnesses"),
    }
  }

  const compiled = path.join(checkout, "packages/cli/dist/vibest")

  return {
    binary: compiled,
    compiled,
    compiledCli: path.join(checkout, "packages/cli/dist/vibestd"),
    harnesses: path.join(checkout, "packages/cli/dist/harnesses"),
  }
}

export const { binary, compiled, compiledCli, harnesses } = target()

export const copyCompiled = async (root: string) => {
  const bin = path.join(root, "bin", "vibest")
  const cli = path.join(root, "libexec", "vibestd")
  await fsPromises.mkdir(path.dirname(bin), { recursive: true })
  await fsPromises.mkdir(path.dirname(cli), { recursive: true })
  await fsPromises.copyFile(compiled, bin)
  await fsPromises.chmod(bin, 0o755)
  await fsPromises.copyFile(compiledCli, cli)
  await fsPromises.chmod(cli, 0o755)

  return bin
}

export const buildVersion = (
  JSON.parse(fs.readFileSync(path.join(checkout, "packages/cli/package.json"), "utf8")) as { version: string }
).version

const shSingle = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
const shWord = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : shSingle(s))

const shellsKeepingTheWorld = async (dir: string, configHome: string, userBashEnv: string | undefined) => {
  await fsPromises.mkdir(dir, { mode: 0o700 })
  const bashEnv = path.join(dir, ".bash_env")
  const first = `PATH=${shSingle(path.dirname(binary))}:$PATH\nexport PATH\nBASH_ENV=${shSingle(bashEnv)}\nexport BASH_ENV\nXDG_CONFIG_HOME=${shSingle(configHome)}\nexport XDG_CONFIG_HOME\n`

  const user = (file: string) =>
    `ZDOTDIR=$__vbe_user\n[[ -r $ZDOTDIR/${file} ]] && source $ZDOTDIR/${file}\nZDOTDIR=$__vbe_zdot\n${first}`

  const history = "HISTFILE=$__vbe_zdot/.zsh_history\n"
  await fsPromises.writeFile(
    path.join(dir, ".zshenv"),
    `__vbe_zdot=$ZDOTDIR\nZDOTDIR=$HOME\n[[ -r $HOME/.zshenv ]] && source $HOME/.zshenv\n__vbe_user=$ZDOTDIR\nZDOTDIR=$__vbe_zdot\n${first}`,
  )
  await fsPromises.writeFile(path.join(dir, ".zprofile"), user(".zprofile"))
  await fsPromises.writeFile(path.join(dir, ".zshrc"), user(".zshrc") + history)
  await fsPromises.writeFile(path.join(dir, ".zlogin"), user(".zlogin") + history)
  await fsPromises.writeFile(
    bashEnv,
    userBashEnv === undefined
      ? ""
      : `__vbe_path=$PATH\n__vbe_config=$XDG_CONFIG_HOME\n[ -r ${shSingle(userBashEnv)} ] && . ${shSingle(userBashEnv)}\nPATH=$__vbe_path\nexport PATH\nXDG_CONFIG_HOME=$__vbe_config\nexport XDG_CONFIG_HOME\nBASH_ENV=${shSingle(bashEnv)}\nexport BASH_ENV\n`,
  )
}

export const releaseStandIn = () =>
  Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const at = decodeURIComponent(new URL(req.url).pathname)
      const tags = { latest: buildVersion, beta: buildVersion }

      const versions = {
        [buildVersion]: {
          name: "@vibest/cli",
          version: buildVersion,
          dist: { shasum: "0000000000000000000000000000000000000000", tarball: "http://127.0.0.1/unused.tgz" },
        },
      }

      if (at.endsWith("/-/package/@vibest/cli/dist-tags")) return Response.json(tags)

      if (at === "/@vibest/cli") return Response.json({ name: "@vibest/cli", "dist-tags": tags, versions })

      return new Response("not found", { status: 404 })
    },
  })

export interface Ran {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export { alive } from "../../tools/reap.ts"

export { removeExpiredWorlds, removeWorldDir } from "./world/teardown.ts"

export class Skip extends Error {}

export const needs = (...bins: Array<string>) => {
  for (const bin of bins) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
}

export const fail = (message: string): never => {
  throw new Error(message)
}

export const expect = (ok: boolean, message: string) => {
  if (!ok) fail(message)
}

export class World {
  readonly home = os.homedir()
  readonly vibestHome: string
  readonly config: { readonly pi: string; readonly claude: string }
  readonly repository: string
  readonly origin: string
  readonly log: Array<{ readonly argv: ReadonlyArray<string>; readonly cwd: string; readonly result: Ran }> = []
  private readonly started: Array<ReturnType<typeof Bun.spawn>> = []
  private readonly releases = releaseStandIn()
  readonly herdrSession: string
  readonly hcSocket: string
  readonly shellDir: string
  readonly configHome: string
  readonly herdrSessions: string
  readonly ownRuntimes = new Set<string>()
  private readonly entryModels: Array<{ readonly stop: () => void }> = []
  private readonly hcCores = new Map<string, number>()
  private readonly servers = new Map<string, number>()

  private constructor(
    readonly root: string,
    readonly profile: Profile,
    readonly login: Readonly<Record<string, string>>,
  ) {
    this.redact = redactor(login)
    this.vibestHome = path.join(root, "vibest")
    this.herdrSession = path.basename(root)
    this.hcSocket = path.join(root, "hc.sock")
    this.shellDir = path.join(root, "shell")
    this.configHome = path.join(root, "config")
    this.herdrSessions = path.join(this.configHome, "herdr", "sessions")
    this.config = {
      pi: path.join(root, "pi-agent"),
      claude: path.join(root, "claude"),
    }
    this.repository = path.join(root, "shop")
    this.origin = path.join(root, "shop-origin.git")
  }

  readonly redact: (text: string) => string

  herdrSocket(session: string) {
    return path.join(this.herdrSessions, session, "herdr.sock")
  }

  writeEvidence(file: string, text: string) {
    return fsPromises.writeFile(file, this.redact(text))
  }

  copyEvidence(from: string, to: string, words: ReadonlyArray<string> = privateValues) {
    return copyEvidence(this.login, from, to, words)
  }

  static async create(login: Readonly<Record<string, string>>, profile: Profile = "user"): Promise<World> {
    const root = await fsPromises.mkdtemp(path.join(worldTmpBase(), "vbe-"))
    await fsPromises.chmod(root, 0o700)
    const w = new World(root, profile, login)

    for (const dir of [w.vibestHome, path.join(root, "tmp")]) await fsPromises.mkdir(dir, { mode: 0o700 })
    await claudeShadow(w.config.claude, profile)
    await fsPromises.mkdir(w.config.pi, { mode: 0o700 })
    await shellsKeepingTheWorld(w.shellDir, w.configHome, login.BASH_ENV)
    await configWithoutHc(w.configHome, userConfigHome(login))
    await w.sh(root, ["git", "init", "-q", "-b", "main", "--bare", w.origin])
    await w.sh(root, ["git", "init", "-q", "-b", "main", w.repository])
    await fsPromises.writeFile(path.join(w.repository, "README.md"), "# shop\n")
    await w.sh(w.repository, ["git", "add", "."])
    await w.sh(w.repository, ["git", "commit", "-q", "-m", "init"])
    await w.sh(w.repository, ["git", "remote", "add", "origin", w.origin])
    await w.sh(w.repository, ["git", "push", "-q", "-u", "origin", "main"])

    return w
  }

  env(extra: Record<string, string | undefined> = {}): Record<string, string> {
    const env: NodeJS.ProcessEnv = Object.fromEntries(
      Object.entries(this.login).filter(([name]) => keptForAModel(name)),
    )

    Object.assign(
      env,
      {
        VIBEST_HOME: this.vibestHome,
        VIBEST_TEST_BUILTINS: this.root,
        PI_CODING_AGENT_DIR: this.config.pi,
        CLAUDE_CONFIG_DIR: this.config.claude,
        AGYX_PROFILE: process.env.AGYX_PROFILE,
        GROK_DISABLE_AUTOUPDATER: "1",
        PATH: [path.dirname(binary), this.login.PATH].join(":"),
        TMPDIR: path.join(this.root, "tmp"),
        HISTFILE: path.join(this.shellDir, ".bash_history"),
        ZDOTDIR: this.shellDir,
        BASH_ENV: path.join(this.shellDir, ".bash_env"),
        XDG_CONFIG_HOME: this.configHome,
        HC_SOCKET: this.hcSocket,
        GIT_AUTHOR_NAME: "vibest e2e",
        GIT_AUTHOR_EMAIL: "e2e@vibest.invalid",
        GIT_COMMITTER_NAME: "vibest e2e",
        GIT_COMMITTER_EMAIL: "e2e@vibest.invalid",
        npm_config_registry: `http://127.0.0.1:${this.releases.port}`,
      },
      extra,
    )

    return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined))
  }

  async run(
    cwd: string,
    argv: ReadonlyArray<string>,
    options: { env?: Record<string, string | undefined>; stdin?: string; timeoutMs?: number; unlogged?: boolean } = {},
  ): Promise<Ran> {
    const env = this.env(options.env)

    const p = Bun.spawn([...argv], {
      cwd,
      env,
      stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
      stdout: "pipe",
      stderr: "pipe",
      timeout: options.timeoutMs ?? 60_000,
    })

    const [stdout, stderr, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ])

    const result = { code, stdout, stderr }
    this.log.push({
      argv: argv.map(this.redact),
      cwd,
      result: options.unlogged
        ? { code, stdout: `<${stdout.length} bytes not kept>`, stderr: `<${stderr.length} bytes not kept>` }
        : result,
    })

    await this.noteServer(env.VIBEST_HOME)

    if (path.basename(argv[0]!) === "hc") this.noteHcCore(env)

    return result
  }

  withSession(args: ReadonlyArray<string>): ReadonlyArray<string> {
    const launch =
      args[0] === "run" ||
      args.length === 0 ||
      (args[0]!.startsWith("-") && args[0] !== "--version" && args[0] !== "--help")

    const runtimeAt = args.indexOf("--runtime")

    if (!launch || (runtimeAt >= 0 && args[runtimeAt + 1] !== "herdr")) return args

    const sessioned =
      args.includes("--runtime-session") || args.includes("--split")
        ? args
        : args[0] === "run"
          ? ["run", "--runtime-session", this.herdrSession, ...args.slice(1)]
          : ["--runtime-session", this.herdrSession, ...args]

    if (sessioned.includes("--runtime")) return sessioned

    return sessioned[0] === "run"
      ? ["run", "--runtime", "herdr", ...sessioned.slice(1)]
      : ["--runtime", "herdr", ...sessioned]
  }

  vibest(
    args: ReadonlyArray<string>,
    options: {
      cwd?: string
      env?: Record<string, string | undefined>
      stdin?: string
      timeoutMs?: number
      unlogged?: boolean
    } = {},
  ) {
    return this.run(options.cwd ?? this.repository, [binary, ...this.withSession(args)], options)
  }

  entryOf(cwd: string, home = this.vibestHome) {
    return entrySessionId(cwd, home)
  }

  async codeFile(name: string, code: string, by: { readonly cwd?: string; readonly sessionId?: string } = {}) {
    const cwd = by.cwd ?? this.repository

    const projectId =
      by.sessionId === undefined
        ? row<{ id: string }>(
            this,
            "SELECT id FROM project WHERE directory IN (?, ?)",
            cwd,
            await fsPromises.realpath(cwd),
          )?.id
        : row<{ id: string }>(this, "SELECT project_id AS id FROM session WHERE id = ?", by.sessionId)?.id

    if (projectId === undefined) throw new Error(`no project for the code file ${name} (${by.sessionId ?? cwd})`)
    const project = path.join(this.vibestHome, "projects", projectId)

    const folder =
      by.sessionId === undefined
        ? path.join(project, "codemode")
        : path.join(project, "sessions", by.sessionId, "codemode")

    await fsPromises.mkdir(folder, { recursive: true })
    await fsPromises.writeFile(path.join(folder, name), code)

    return name
  }

  async entry(options: Omit<Parameters<World["startEntry"]>[0], "harness" | "env" | "timeoutMs"> = {}) {
    if ((await this.entryOf(options.cwd ?? this.repository)) !== undefined) return
    await this.ok(["server", "start"], {
      ...(options.cwd !== undefined && { cwd: options.cwd }),
      env: options.processEnv ?? {},
    })
    const model = entryModel()
    this.entryModels.push(model)

    const dir = await piShadow(path.join(this.root, `pi-entry-${this.entryModels.length}`), this.profile, {
      fake: { baseUrl: model.url },
    })

    if (options.runtime !== "hc" && options.socket === undefined)
      await this.ensureHerdr(options.session ?? this.herdrSession, this.env(options.processEnv))
    await this.startEntry({ ...options, harness: "pi", env: { PI_CODING_AGENT_DIR: dir }, timeoutMs: 90_000 })
    const cwd = options.cwd ?? this.repository
    await until("the root session", async () => (await this.entryOf(cwd)) !== undefined, 90_000)
  }

  async viaEntry(
    args: ReadonlyArray<string>,
    options: {
      cwd?: string
      env?: Record<string, string | undefined>
      timeoutMs?: number
      bin?: string
      asIs?: boolean
    } = {},
  ): Promise<Ran> {
    const cwd = options.cwd ?? this.repository
    let entry: string | undefined
    await until(
      `the root session in ${cwd} to run vibest ${args.join(" ")}`,
      async () => (entry = await this.entryOf(cwd, options.env?.VIBEST_HOME)) !== undefined,
      60_000,
    )
    const run = nextEntryRun()
    const vars = Object.entries(options.env ?? {})

    const env = [
      ...vars.flatMap(([key, value]) => (value === undefined ? ["-u", key] : [])),
      ...vars.flatMap(([key, value]) => (value === undefined ? [] : [`${key}=${value}`])),
    ]

    const argv = [
      ...(env.length > 0 ? ["env", ...env] : []),
      options.bin ?? binary,
      ...(options.asIs ? args : this.withSession(args)),
    ]

    const vibest = (more: ReadonlyArray<string>) =>
      this.run(cwd, [options.bin ?? binary, ...more], options.env === undefined ? {} : { env: options.env })

    const out = path.join(this.root, `entry-run-${run}`)
    const command = `{ ${argv.map(shWord).join(" ")}; } > ${shWord(out)} 2>&1; echo $? > ${shWord(`${out}.exit.tmp`)} && mv ${shWord(`${out}.exit.tmp`)} ${shWord(`${out}.exit`)}`
    const sent = await vibest(["send", entry!, "--", entryRunMessage(run, command)])
    expect(sent.code === 0, `vibest send to the entry exited ${sent.code}: ${sent.stderr}${sent.stdout}`)
    await until(
      `the root session to run vibest ${args.join(" ")}`,
      () => publishedStatus(`${out}.exit`) !== undefined,
      (options.timeoutMs ?? 60_000) + 60_000,
    )
    const code = publishedStatus(`${out}.exit`)!
    const output = fs.readFileSync(out, "utf8").trim()
    const result = { code, stdout: output, stderr: output }
    this.log.push({ argv: ["(entry)", binary, ...args].map(this.redact), cwd, result })

    return result
  }

  async okViaEntry(args: ReadonlyArray<string>, options: Parameters<World["viaEntry"]>[1] = {}): Promise<string> {
    const r = await this.viaEntry(args, options)
    expect(
      r.code === 0,
      `vibest ${args.join(" ")} (from the entry) exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`,
    )

    return r.stdout
  }

  foreignTerminals(): ReadonlyArray<string> {
    return foreignTerminalsIn(this.vibestHome, this.root, this.herdrSession, this.ownRuntimes)
  }

  tty(
    args: ReadonlyArray<string>,
    answers: string,
    options: { cwd?: string; env?: Record<string, string | undefined>; timeoutMs?: number } = {},
  ) {
    const pty = ["python3", "-I", path.join(import.meta.dirname, "terminal.py"), binary, ...this.withSession(args)]

    return this.run(options.cwd ?? this.repository, pty, { ...options, stdin: answers })
  }

  async ok(args: ReadonlyArray<string>, options: Parameters<World["vibest"]>[1] = {}): Promise<string> {
    const r = await this.vibest(args, options)
    expect(r.code === 0, `vibest ${args.join(" ")} exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`)

    return r.stdout
  }

  async json<A = unknown>(args: ReadonlyArray<string>, options: Parameters<World["vibest"]>[1] = {}): Promise<A> {
    return JSON.parse(await this.ok(args, options)) as A
  }

  async api<A = unknown>(urlPath: string, cwd = this.repository): Promise<A> {
    const reply = await vibestd(this, cwd, "GET", urlPath)
    expect("result" in reply, `GET ${urlPath} in ${cwd}: ${JSON.stringify(reply)}`)

    return (reply as { result: A }).result
  }

  async activePlugins(options: Parameters<World["vibest"]>[1] = {}): Promise<ReadonlyArray<string>> {
    const doctor = await this.ok(["doctor"], { timeoutMs: 120_000, ...options })

    return /\nPlugins\n {2}✓ active: (.*)/.exec(doctor)?.[1]?.split(", ") ?? []
  }

  private async sh(cwd: string, argv: ReadonlyArray<string>) {
    const r = await this.run(cwd, argv)
    expect(r.code === 0, `${argv.join(" ")}: ${r.stderr}`)
  }

  async serverPid(): Promise<number | undefined> {
    const text = await fsPromises.readFile(path.join(this.vibestHome, "vibestd.json"), "utf8").catch(() => "")

    try {
      const pid = (JSON.parse(text) as { pid?: Schema.Json }).pid

      return Predicate.isNumber(pid) && pid > 0 ? pid : undefined
    } catch {
      return undefined
    }
  }

  async stopServer() {
    const server = await recordedVibestd(path.join(this.vibestHome, "vibestd.json"))

    if (server !== undefined) await endVibestd(server, 10_000)
  }

  async freshServer(options: Parameters<World["vibest"]>[1] = {}) {
    await this.stopServer()
    await this.ok(["server", "start"], options)
  }

  async killServer(pid: number | undefined) {
    expect(pid !== undefined, "no vibestd pid")
    process.kill(pid!, "SIGKILL")
    await until("vibestd gone", () => !alive(pid!), 10_000)
  }

  private noteHerdr(session: string, socket: string) {
    const pids = Bun.spawnSync(["lsof", "-t", socket], { stdout: "pipe", stderr: "ignore" })
      .stdout.toString()
      .split(/\s+/)
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 1)

    for (const pid of new Set(pids)) {
      const command = commandOf(pid).trim()

      if (command.includes("herdr") && command.includes(session)) note(pid, command, this.root)
    }
  }

  private noteHcCore(env: Record<string, string | undefined>) {
    const runtimeDir = env.XDG_RUNTIME_DIR

    const socket =
      env.HC_SOCKET ??
      (runtimeDir === undefined
        ? undefined
        : path.join(runtimeDir, "herdr-core", `${env.HC_SESSION ?? "default"}.sock`))

    if (socket === undefined || !socket.startsWith(`${this.root}/`) || !fs.existsSync(socket)) return
    const known = this.hcCores.get(socket)

    if (known !== undefined && alive(known)) return

    const pids = Bun.spawnSync(["lsof", "-t", socket], { stdout: "pipe", stderr: "ignore" })
      .stdout.toString()
      .split(/\s+/)
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 1)

    for (const pid of new Set(pids)) {
      const command = commandOf(pid).trim()

      if (!/^\S*\bhc\s/.test(command)) continue
      note(pid, command, this.root, this.root)
      this.hcCores.set(socket, pid)
    }
  }

  private async noteServer(home: string | undefined) {
    if (home === undefined) return
    const text = await fsPromises.readFile(path.join(home, "vibestd.json"), "utf8").catch(() => "")
    let parsed: { pid?: Schema.Json; startedAt?: Schema.Json }

    try {
      parsed = JSON.parse(text) as { pid?: Schema.Json; startedAt?: Schema.Json }
    } catch {
      return
    }

    if (
      !Predicate.isNumber(parsed.pid) ||
      !Predicate.isNumber(parsed.startedAt) ||
      this.servers.get(home) === parsed.pid
    )
      return
    const command = commandOf(parsed.pid).trim()
    const lead = parsed.startedAt - startedMs(parsed.pid)

    if (command === "" || !(lead > -1_000 && lead < 60_000)) return
    note(parsed.pid, command, this.root)
    this.servers.set(home, parsed.pid)
  }

  private async ensureHerdr(session: string, env: Record<string, string>) {
    const socket = this.herdrSocket(session)

    if (fs.existsSync(socket)) {
      this.noteHerdr(session, socket)

      return socket
    }

    const server = Bun.spawn(["herdr", "server", "--session", session], {
      env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })

    server.unref()
    this.started.push(server)
    note(server.pid, `herdr server --session ${session}`, this.root)
    await until(`herdr session ${session}`, () => fs.existsSync(socket), 20_000)
    this.noteHerdr(session, socket)

    return socket
  }

  async startEntry(input: {
    readonly harness?: string
    readonly env?: Record<string, string>
    readonly cwd?: string
    readonly session?: string
    readonly socket?: string
    readonly runtime?: string
    readonly extra?: ReadonlyArray<string>
    readonly bin?: string
    readonly name?: string
    readonly timeoutMs?: number
    readonly processEnv?: Record<string, string | undefined>
    readonly hc?: {
      readonly run: (...args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>
      readonly terminal?: string
    }
  }) {
    const cwd = input.cwd ?? this.repository
    const timeoutMs = input.timeoutMs ?? 60_000
    const vars = input.env ?? {}

    if (input.runtime === "hc") {
      if (input.hc === undefined) throw new Error("startEntry on hc needs the check's hc runner")
      const name = input.hc.terminal ?? input.name ?? `main-${Date.now()}`

      if (input.hc.terminal === undefined) {
        const opened = await input.hc.run("run", "--bg", "--keep", "--name", name)
        expect(opened.code === 0, `hc run: ${opened.stderr}${opened.stdout}`)
      }

      const prefix = Object.entries(vars)
        .map(([key, value]) => `${key}=${shSingle(value)}`)
        .join(" ")

      const program = input.bin ?? "vibest"

      const args = [program, ...(input.harness ? ["--harness", input.harness] : []), ...(input.extra ?? [])]
        .map(shSingle)
        .join(" ")

      const typed = await input.hc.run(
        "send",
        name,
        `cd ${shSingle(cwd)} && ${prefix} ${args}`.replace(/ +/g, " ").trim(),
      )

      expect(typed.code === 0, `hc send: ${typed.stderr}${typed.stdout}`)
    } else {
      const session = input.session ?? this.herdrSession
      const socket = input.socket ?? (await this.ensureHerdr(session, this.env(input.processEnv)))
      const workspace = await herdr(socket, "workspace.create", { cwd, focus: false, label: "project" })
      const workspaceId = (workspace.workspace as { workspace_id: string }).workspace_id

      const created = await herdr(socket, "tab.create", {
        cwd,
        env: { ...this.env(input.processEnv), ...vars },
        focus: true,
        workspace_id: workspaceId,
      })

      const pane = (created.root_pane as { pane_id: string }).pane_id
      const shells = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "nu"])
      await until(
        "the pane shell",
        async () => {
          const info = await herdr(socket, "pane.process_info", { pane_id: pane })

          const fg =
            (info.process_info as { foreground_processes?: Array<{ name: string }> } | undefined)
              ?.foreground_processes ?? []

          return fg.length > 0 && fg.every((proc) => shells.has(proc.name.replace(/^-/, "").replace(/^.*\//, "")))
        },
        30_000,
      )
      const program = input.bin ?? binary

      const args = [program, ...(input.harness ? ["--harness", input.harness] : []), ...(input.extra ?? [])]
        .map(shSingle)
        .join(" ")

      await herdr(socket, "pane.send_text", { pane_id: pane, text: args })
      await herdr(socket, "pane.send_keys", { pane_id: pane, keys: ["enter"] })
    }

    const entryHome = input.env?.VIBEST_HOME ?? input.processEnv?.VIBEST_HOME ?? this.vibestHome
    await until("the root session", async () => (await this.entryOf(cwd, entryHome)) !== undefined, timeoutMs)
    await this.noteServer(this.vibestHome)

    if (input.env?.VIBEST_HOME !== undefined) await this.noteServer(input.env.VIBEST_HOME)

    if (input.processEnv?.VIBEST_HOME !== undefined) await this.noteServer(input.processEnv.VIBEST_HOME)
  }

  private async killStarted() {
    for (const p of this.started) if (p.exitCode === null) p.kill()
    const deadline = Date.now() + 3_000

    while (this.started.some((p) => p.exitCode === null) && Date.now() < deadline) await Bun.sleep(50)

    for (const p of this.started) {
      if (p.exitCode !== null || p.pid === undefined) continue

      try {
        process.kill(p.pid, "SIGKILL")
      } catch (e) {
        if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e
      }
    }

    await Promise.all(this.started.map((p) => p.exited))
  }

  async close() {
    const errors: Array<unknown> = []

    const step = async (run: () => Promise<void>) => {
      try {
        await run()
      } catch (e) {
        errors.push(e)
      }
    }

    const sessionsDir = this.herdrSessions

    const run = (args: ReadonlyArray<string>, extra: Record<string, string | undefined> = {}) =>
      this.run(this.root, ["herdr", ...args], { timeoutMs: 20_000, env: extra })

    const names = sessionNamesForWorld(
      await fsPromises.readdir(sessionsDir).catch(() => [] as Array<string>),
      this.herdrSession,
    )

    const servers = names
      .flatMap((name) => herdrServers(path.join(sessionsDir, name, "herdr.sock"), name))
      .map((pid) => ({ pid, started: startedAt(pid) }))

    const exited = () => servers.every(({ pid, started }) => !alive(pid) || startedAt(pid) !== started)

    try {
      await step(() => this.stopServer())
      await step(() => stopRecordedServer(this.root))

      for (const name of names) await step(() => run(["session", "stop", name]).then(() => undefined))
      await step(() => stopSocketsUnder(this.root, (args, extra) => run(args, extra).then(() => undefined)))

      for (const name of names) await step(() => endHerdrSocket(path.join(sessionsDir, name, "herdr.sock"), name))

      await step(() =>
        stopHcSocketsUnder(this.root, (args, extra) =>
          this.run(this.root, ["hc", ...args], { timeoutMs: 15_000, env: extra }).then(() => undefined),
        ),
      )
      await step(() => this.killStarted())
      await step(() => until("this world's herdr servers to exit", exited, 10_000))

      for (const name of names) {
        await step(() => run(["session", "delete", name]).then(() => undefined))
        await step(() => removeStoppedSession(path.join(sessionsDir, name)).then(() => undefined))
      }

      await step(() => endWorldProcesses(this.root))
    } finally {
      this.releases.stop(true)

      for (const model of this.entryModels) model.stop()
    }

    if (errors[0] !== undefined) throw errors[0]
  }
}

export { EXECUTIONS, herdrPane, eventSnapshot, parseTerminalJson, readDb, SESSIONS } from "./world/db.ts"

export const row = <A>(w: World, sql: string, ...args: Array<string | number>) => {
  const db = readDb(path.join(w.vibestHome, "vibest.db"))

  try {
    return (db.query(sql).get(...args) ?? undefined) as A | undefined
  } finally {
    db.close()
  }
}

export const rows = <A>(w: World, sql: string, ...args: Array<string | number>) => {
  const db = readDb(path.join(w.vibestHome, "vibest.db"))

  try {
    return db.query(sql).all(...args) as Array<A>
  } finally {
    db.close()
  }
}

export const dbAt =
  (home: string) =>
  <A>(sql: string, ...args: Array<string>) => {
    const db = readDb(path.join(home, "vibest.db"))

    try {
      return db.query(sql).get(...args) as A | null
    } finally {
      db.close()
    }
  }

export const factsOf = (w: World, sessionId: string) =>
  rows<{ type: string }>(w, "SELECT type FROM event WHERE aggregate_id = ? ORDER BY seq", sessionId).map((r) =>
    r.type.replace(/\.\d+$/, ""),
  )

export const expectFacts = (w: World, sessionId: string, expected: ReadonlyArray<string>) => {
  const recorded = factsOf(w, sessionId)
  let next = 0

  for (const type of recorded) if (type === expected[next]) next++
  expect(
    next === expected.length,
    `session ${sessionId} recorded ${recorded.join(", ")}, not ${expected.join(", ")} in that order`,
  )
}

export const expectReplied = async (w: World, sub: string) => {
  expectFacts(w, sub, [
    "session.inbox.enqueued",
    "session.created",
    "process.started",
    "session.execution.allocated",
    "session.inbox.delivery.started",
    "process.updated",
    "session.execution.started",
    "session.execution.succeeded",
  ])

  const task = row<{ status: string; execution: number | null }>(
    w,
    "SELECT i.status, i.recipient_execution_id AS execution FROM inbox i JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id WHERE i.recipient_session_id = ?",
    sub,
  )

  expect(
    task?.execution !== null && (task?.status === "delivered" || task?.status === "delivering"),
    `${sub}'s task row: ${JSON.stringify(task)}`,
  )

  const execution = row<{ status: string; reply: string | null }>(
    w,
    "SELECT outcome AS status, reply FROM execution WHERE session_id = ? AND id = ?",
    sub,
    task!.execution!,
  )

  expect(
    execution?.status === "succeeded" && execution.reply !== null,
    `${sub}'s task execution: ${JSON.stringify(execution)}`,
  )
}

export const exitStatusOf = (content: string) => (/^\d+\s*$/.test(content) ? Number(content) : undefined)

const publishedStatus = (file: string) =>
  fs.existsSync(file) ? exitStatusOf(fs.readFileSync(file, "utf8")) : undefined

export const until = async (what: string, ok: () => Promise<boolean> | boolean, timeoutMs = 10_000) => {
  for (const deadline = Date.now() + timeoutMs; !(await ok()); await Bun.sleep(100))
    if (Date.now() > deadline) fail(`timed out waiting for ${what}`)
}

const waitForEntryInLs = async <A extends { agent: string }>(
  w: World,
  cwd: string,
  timeoutMs: number,
  found: (entry: A) => boolean,
) => {
  let entry: A | undefined
  await until(
    "the root session in vibest ls",
    async () => {
      entry = (await w.json<{ data: Array<A> }>(["ls"], { cwd })).data.find((e) => e.agent === "coordinator")

      return entry !== undefined && found(entry)
    },
    timeoutMs,
  )

  return entry!
}

export const entryInLs = <A extends { agent: string }>(w: World, cwd: string, timeoutMs: number) =>
  waitForEntryInLs<A>(w, cwd, timeoutMs, () => true)

export const entryIdInLs = async (w: World, cwd: string, timeoutMs: number) =>
  (
    await waitForEntryInLs<{ agent: string; sessionId?: string | null }>(
      w,
      cwd,
      timeoutMs,
      (entry) => (entry.sessionId ?? "") !== "",
    )
  ).sessionId!

export const paneOf = (w: World, id: string) =>
  herdrPane(
    row<{ terminal: string | null }>(
      w,
      "SELECT terminal FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1",
      id,
    )?.terminal,
  )

export const runtimeOf = (w: World, id: string) =>
  JSON.parse(
    row<{ runtime: string | null }>(w, `SELECT runtime FROM ${SESSIONS} s WHERE id = ?`, id)?.runtime ?? "{}",
  ) as { kind?: string; id?: string }

export const herdr = (socket: string, method: string, params: Schema.JsonObject) =>
  new Promise<Schema.JsonObject>((resolve, reject) => {
    const id = crypto.randomUUID()
    let buffer = ""
    Bun.connect({
      unix: socket,
      socket: {
        open: (s) => void s.write(`${JSON.stringify({ id, method, params })}\n`),
        data: (s, chunk) => {
          buffer += Buffer.from(chunk).toString("utf8")

          for (const line of buffer.split("\n").slice(0, -1)) {
            const m = JSON.parse(line) as { id?: string; result?: Schema.JsonObject; error?: Schema.Json }

            if (m.id !== id) continue
            s.end()

            if (m.error) reject(new Error(`herdr ${method}: ${JSON.stringify(m.error)}`))
            else resolve(m.result ?? {})
          }

          buffer = buffer.slice(buffer.lastIndexOf("\n") + 1)
        },
        error: (_s, e) => reject(e),
      },
    }).catch(reject)
  })

export { vibestd, vibestdEvents } from "./world-http.ts"

export const runId = async (w: World, args: ReadonlyArray<string>, options: Parameters<World["okViaEntry"]>[1] = {}) =>
  (JSON.parse(await w.okViaEntry(["run", ...args], options)) as { sessionId: string }).sessionId

export const replyOf = async (w: World, sub: string, cwd?: string) =>
  (await w.json<{ reply?: { text?: string | null } | null }>(["result", sub], cwd === undefined ? {} : { cwd })).reply
    ?.text ?? ""

export const transcript = async (w: World, cwd: string, claudeConfig = path.join(w.home, ".claude")) => {
  const dir = path.join(claudeConfig, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"))
  const files = (await fsPromises.readdir(dir).catch(() => [] as Array<string>)).filter((f) => f.endsWith(".jsonl"))
  const entries: Array<{ type?: string | undefined; raw: string; text: string }> = []

  for (const f of files)
    for (const raw of (await fsPromises.readFile(path.join(dir, f), "utf8")).split("\n").slice(0, -1).filter(Boolean)) {
      const e = JSON.parse(raw) as { type?: string; message?: { content?: Schema.Json } }
      const content = e.message?.content

      const text = Predicate.isString(content)
        ? content
        : Array.isArray(content)
          ? content.map((c: { text?: string }) => c.text ?? "").join("")
          : ""

      entries.push({ type: e.type, raw, text })
    }

  return entries
}

export const onPath = (bin: string) => Bun.which(bin) !== null
