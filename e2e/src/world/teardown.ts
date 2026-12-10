import fs from "node:fs/promises"
import path from "node:path"

import { Predicate, type Schema } from "effect"

import { alive, commandOf, endNoted, endOwned, startedAt, startedMs } from "../../../tools/reap.ts"
import {
  DAY_MS,
  isWorldDirectoryName,
  pathsNamed,
  removeStoppedSession,
  socketListening,
  sweepTargets,
  worldOfHerdrSession,
  worldTmpBase,
} from "../runner/cleanup.ts"

const datedDirs = async (dir: string, keep: (name: string) => boolean) => {
  const found: Array<{ name: string; mtimeMs: number }> = []

  for (const name of await fs.readdir(dir).catch(() => [] as Array<string>)) {
    if (!keep(name)) continue
    const st = await fs.lstat(path.join(dir, name)).catch(() => undefined)

    if (st?.isDirectory()) found.push({ name, mtimeMs: st.mtimeMs })
  }

  return found
}

const sessionOfSocket = (sock: string) => {
  const name = path.basename(path.dirname(sock))
  const sessions = path.dirname(path.dirname(sock))
  const herdrDir = path.dirname(sessions)

  if (path.basename(sessions) !== "sessions" || path.basename(herdrDir) !== "herdr") return undefined

  return { name, xdg: path.dirname(herdrDir) }
}

export const stopSocketsUnder = async (
  root: string,
  run: (args: ReadonlyArray<string>, env: Record<string, string>) => Promise<void>,
) => {
  for (const sock of await pathsNamed(root, "herdr.sock")) {
    const session = sessionOfSocket(sock)

    if (session === undefined) continue
    const env = { XDG_CONFIG_HOME: session.xdg }

    const forget = async (args: ReadonlyArray<string>) => {
      try {
        await run(args, env)
      } catch {
        return
      }
    }

    await forget(["session", "stop", session.name])
    await forget(["session", "delete", session.name])

    if (!(await socketListening(sock))) continue

    const pids = Bun.spawnSync(["lsof", "-t", sock], { stdout: "pipe", stderr: "ignore" })
      .stdout.toString()
      .split(/\s+/)
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 1)

    for (const pid of new Set(pids)) {
      try {
        process.kill(pid, "SIGTERM")
      } catch (e) {
        if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e
      }
    }

    const deadline = Date.now() + 5_000

    while ((await socketListening(sock)) && Date.now() < deadline) await Bun.sleep(50)

    if (!(await socketListening(sock))) continue

    for (const pid of new Set(pids)) {
      try {
        process.kill(pid, "SIGKILL")
      } catch (e) {
        if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e
      }
    }
  }
}

export const stopHcSocketsUnder = async (
  root: string,
  runHc: (args: ReadonlyArray<string>, env: Record<string, string>) => Promise<void> = hcRun,
) => {
  for (const sock of await pathsNamed(root, "hc.sock")) {
    const forget = async (args: ReadonlyArray<string>) => {
      try {
        await runHc(args, { HC_SOCKET: sock })
      } catch {
        return
      }
    }

    await forget(["server", "stop"])

    if (!(await socketListening(sock))) continue

    const pids = Bun.spawnSync(["lsof", "-t", sock], { stdout: "pipe", stderr: "ignore" })
      .stdout.toString()
      .split(/\s+/)
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 1 && pid !== process.pid)

    for (const pid of new Set(pids)) {
      try {
        process.kill(pid, "SIGTERM")
      } catch (e) {
        if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e
      }
    }

    const deadline = Date.now() + 5_000

    while ((await socketListening(sock)) && Date.now() < deadline) await Bun.sleep(50)

    if (!(await socketListening(sock))) continue

    for (const pid of new Set(pids)) {
      try {
        process.kill(pid, "SIGKILL")
      } catch (e) {
        if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e
      }
    }
  }
}

export const herdrServers = (sock: string, name: string) => {
  const pids = Bun.spawnSync(["lsof", "-t", sock], { stdout: "pipe", stderr: "ignore" })
    .stdout.toString()
    .split(/\s+/)
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 1)

  return [...new Set(pids)].filter((pid) => {
    const command = commandOf(pid)

    return command.includes("herdr") && command.includes(name)
  })
}

export const endHerdrSocket = async (sock: string, name: string) => {
  if (!(await socketListening(sock))) return

  for (const pid of herdrServers(sock, name)) endOwned(pid, name)
}

export const recordedVibestd = async (file: string) => {
  const text = await fs.readFile(file, "utf8").catch(() => "")
  let parsed: { pid?: Schema.Json; socket?: Schema.Json; command?: Schema.Json; startedAt?: Schema.Json }

  try {
    parsed = JSON.parse(text) as {
      pid?: Schema.Json
      socket?: Schema.Json
      command?: Schema.Json
      startedAt?: Schema.Json
    }
  } catch {
    return undefined
  }

  const marker = Array.isArray(parsed.command) ? parsed.command.filter(Predicate.isString).join(" ") : ""

  if (!Predicate.isNumber(parsed.pid) || marker === "" || !alive(parsed.pid)) return undefined

  if (!commandOf(parsed.pid).includes(marker) || !Predicate.isNumber(parsed.startedAt)) return undefined
  const lead = parsed.startedAt - startedMs(parsed.pid)

  if (!(lead > -1_000 && lead < 60_000)) return undefined

  return { pid: parsed.pid, marker, socket: Predicate.isString(parsed.socket) ? parsed.socket : "" }
}

export const endVibestd = async (server: { pid: number; marker: string }, waitMs: number) => {
  try {
    process.kill(server.pid, "SIGTERM")
  } catch (e) {
    if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e

    return
  }

  for (const deadline = Date.now() + waitMs; alive(server.pid) && Date.now() < deadline;) await Bun.sleep(50)

  if (alive(server.pid)) endOwned(server.pid, server.marker)
}

export const stopRecordedServer = async (root: string) => {
  const realRoot = await fs.realpath(root).catch(() => root)
  const under = (dir: string, target: string) => target === dir || target.startsWith(dir + path.sep)

  for (const file of [...(await pathsNamed(root, "vibestd.json")), ...(await pathsNamed(root, "vibestd.pid"))]) {
    const server = await recordedVibestd(file)

    if (server === undefined || server.socket === "") continue
    const realSocket = await fs.realpath(server.socket).catch(() => server.socket)

    if (![root, realRoot].some((dir) => [server.socket, realSocket].some((target) => under(dir, target)))) continue
    await endVibestd(server, 2_000)
  }
}

const herdrRun = async (args: ReadonlyArray<string>, extra: Record<string, string> = {}) => {
  const env = { ...extra }

  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("HERDR_") && env[key] === undefined) env[key] = value
  }

  const child = Bun.spawn(["herdr", ...args], { env, stdin: "ignore", stdout: "ignore", stderr: "ignore" })
  const timer = setTimeout(() => child.kill(), 20_000)
  await child.exited
  clearTimeout(timer)
}

const hcRun = async (args: ReadonlyArray<string>, extra: Record<string, string> = {}) => {
  const env = { ...extra }

  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && env[key] === undefined) env[key] = value
  }

  let child: ReturnType<typeof Bun.spawn>

  try {
    child = Bun.spawn(["hc", ...args], { env, stdin: "ignore", stdout: "ignore", stderr: "ignore" })
  } catch {
    return
  }

  const timer = setTimeout(() => child.kill(), 15_000)
  await child.exited
  clearTimeout(timer)
}

const worldDirExists = (root: string) =>
  fs.stat(root).then(
    () => true,
    () => false,
  )

const worldVariables = ["VIBEST_HOME", "HC_SOCKET", "XDG_RUNTIME_DIR", "XDG_STATE_HOME", "XDG_CONFIG_HOME"]

const processTable = (flags: Array<string>) => {
  const out = Bun.spawnSync(["ps", ...flags, "-ww", "-u", String(process.getuid?.() ?? 0), "-o", "pid=,command="], {
    stdout: "pipe",
    stderr: "ignore",
  }).stdout.toString()

  const table = new Map<number, string>()

  for (const [, pid, command] of out.matchAll(/^\s*(\d+) (.*)$/gm))
    if (Number(pid) > 1 && Number(pid) !== process.pid) table.set(Number(pid), command ?? "")

  return table
}

const splitEnvironment = (text: string) => (text === "" ? undefined : text.split(/ (?=[A-Za-z_][A-Za-z0-9_]*=)/))

export const environments = async (commands: Map<number, string>) => {
  const found = new Map<number, Array<string> | undefined>()

  if (process.platform === "linux") {
    for (const pid of commands.keys())
      found.set(
        pid,
        await fs.readFile(`/proc/${pid}/environ`, "utf8").then(
          (text) => text.split("\0"),
          () => undefined,
        ),
      )

    return found
  }

  for (const [pid, line] of processTable(["-E"])) {
    const command = commands.get(pid)

    if (command !== undefined)
      found.set(pid, splitEnvironment(line.startsWith(command) ? line.slice(command.length).trim() : ""))
  }

  return found
}

export const environmentOf = async (pid: number) => (await environments(processTable([]))).get(pid)

export const endWorldProcesses = async (root: string) => {
  const file = process.env.VIBEST_REAP_FILE

  if (file !== undefined) await endNoted(file, root)
  const roots = [...new Set([root, await fs.realpath(root).catch(() => root)])]
  const marks = worldVariables.flatMap((name) => roots.flatMap((dir) => [`${name}=${dir}`, `${name}=${dir}/`]))
  const commands = processTable([])
  const found: Array<{ pid: number; command: string; started: string }> = []

  for (const [pid, environment] of await environments(commands)) {
    if (
      environment?.some((entry) => marks.some((mark) => (mark.endsWith("/") ? entry.startsWith(mark) : entry === mark)))
    )
      found.push({ pid, command: commands.get(pid) ?? "", started: startedAt(pid) })
  }

  const same = (row: (typeof found)[number]) =>
    alive(row.pid) && commandOf(row.pid).trim() === row.command.trim() && startedAt(row.pid) === row.started

  const send = (pid: number, signal: NodeJS.Signals) => {
    try {
      process.kill(pid, signal)
    } catch (e) {
      if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e
    }
  }

  for (const row of found) if (same(row)) send(row.pid, "SIGTERM")

  for (const deadline = Date.now() + 2_000; found.some(same) && Date.now() < deadline;) await Bun.sleep(50)

  for (const row of found) if (same(row)) send(row.pid, "SIGKILL")
}

export const removeWorldDir = async (root: string) => {
  const deadline = Date.now() + 20_000
  let removed = false

  while (Date.now() < deadline) {
    if (await worldDirExists(root)) {
      removed = true
      await endWorldProcesses(root)
      await fs.rm(root, { recursive: true, force: true }).catch(() => undefined)
      await Bun.sleep(200)
      continue
    }

    if (!removed) return
    await Bun.sleep(1_000)

    if (!(await worldDirExists(root))) return
  }
}

export const removeExpiredWorlds = async (options: {
  sessionsDir: string
  tmpBase?: string
  now?: number
  maxAgeMs?: number
  run?: (args: ReadonlyArray<string>, env?: Record<string, string>) => Promise<void>
  runHc?: (args: ReadonlyArray<string>, env: Record<string, string>) => Promise<void>
}) => {
  const tmpBase = options.tmpBase ?? worldTmpBase()
  const sessionsDir = options.sessionsDir
  const now = options.now ?? Date.now()
  const maxAgeMs = options.maxAgeMs ?? DAY_MS
  const run = options.run ?? herdrRun
  const runHc = options.runHc ?? hcRun

  const forget = async (task: () => Promise<void>) => {
    try {
      await task()
    } catch {
      return
    }
  }

  const worlds = await datedDirs(tmpBase, isWorldDirectoryName)
  const sessions = await datedDirs(sessionsDir, (name) => worldOfHerdrSession(name) !== undefined)
  const targets = sweepTargets(worlds, sessions, now, maxAgeMs)
  const stuck = new Set<string>()

  for (const world of targets.worlds) {
    const root = path.join(tmpBase, world)
    await stopRecordedServer(root)
    await stopSocketsUnder(root, run)
    await stopHcSocketsUnder(root, runHc)
  }

  for (const name of targets.sessions) {
    const world = worldOfHerdrSession(name)
    await forget(() => run(["session", "stop", name]))
    await forget(() => run(["session", "delete", name]))

    if (!(await removeStoppedSession(path.join(sessionsDir, name))) && world !== undefined) stuck.add(world)
  }

  for (const world of targets.worlds) {
    if (stuck.has(world)) continue
    await removeWorldDir(path.join(tmpBase, world))
  }
}
