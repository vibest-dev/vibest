import { expect, test } from "bun:test"
import childProcess from "node:child_process"
import fs from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"

import { note, startedMs } from "@vibest/vitest/reap"

import { DAY_MS, pathsNamed, sweepTargets } from "../src/runner/cleanup.ts"
import { alive, removeExpiredWorlds, removeWorldDir, World } from "../src/world.ts"
import { environmentOf, stopHcSocketsUnder, stopRecordedServer, stopSocketsUnder } from "../src/world/teardown.ts"

test("a kept world and its sessions are swept only once they are a day old", () => {
  const now = 10 * DAY_MS
  const old = now - DAY_MS - 1
  const young = now - 1

  const targets = sweepTargets(
    [
      { name: "vbe-AbC123", mtimeMs: old },
      { name: "vbe-Exact1", mtimeMs: now - DAY_MS },
      { name: "vbe-XyZ789", mtimeMs: young },
      { name: "vbe-not-a-world", mtimeMs: old },
    ],
    [
      { name: "vbe-AbC123", mtimeMs: young },
      { name: "vbe-AbC123-inbox", mtimeMs: old },
      { name: "vbe-XyZ789-other", mtimeMs: old },
      { name: "vbe-OldOr1", mtimeMs: old },
      { name: "vbe-NewOr1", mtimeMs: young },
      { name: "vibest", mtimeMs: old },
      { name: "vbt-30ad4ae9", mtimeMs: old },
    ],
    now,
  )

  expect(targets.worlds).toEqual(["vbe-AbC123"])
  expect(targets.sessions).toEqual(["vbe-AbC123", "vbe-AbC123-inbox", "vbe-OldOr1"])
})

test("a herdr socket nested in a world is found by name", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-cleanup-test-"))
  const dir = path.join(root, "b", "c", "herdr", "sessions", "default")
  await fs.mkdir(dir, { recursive: true })
  const server = net.createServer()
  server.unref()
  const sock = path.join(dir, "herdr.sock")

  try {
    await new Promise<void>((resolve) => server.listen(sock, () => resolve()))
    expect(await pathsNamed(root, "herdr.sock")).toEqual([sock])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("the sweep removes an old world with its herdr sessions, and leaves a live one", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-cleanup-test-"))
  const sessions = path.join(tmp, "sessions")
  await fs.mkdir(sessions)
  const now = Date.now()
  const oldAt = new Date(now - 2 * DAY_MS)

  const touch = async (dir: string, at: Date) => {
    await fs.mkdir(dir, { recursive: true })
    await fs.utimes(dir, at, at)
  }

  const server = net.createServer()
  server.unref()

  try {
    await touch(path.join(tmp, "vbe-AbC123"), oldAt)
    await touch(path.join(sessions, "vbe-AbC123"), oldAt)
    await touch(path.join(sessions, "vbe-AbC123-inbox"), oldAt)
    await touch(path.join(tmp, "vbe-XyZ789"), new Date(now))
    await touch(path.join(sessions, "vbe-XyZ789"), new Date(now))
    await touch(path.join(tmp, "vbe-not-a-world"), oldAt)
    await touch(path.join(sessions, "vibest"), oldAt)
    await touch(path.join(sessions, "vbe-OldOr1"), oldAt)
    await touch(path.join(sessions, "vbe-NewOr1"), new Date(now))
    const unrelated = path.join(tmp, "vbe-Live01")
    await touch(unrelated, oldAt)
    await fs.mkdir(path.join(unrelated, "vibest"), { recursive: true })
    await fs.writeFile(
      path.join(unrelated, "vibest", "vibestd.json"),
      JSON.stringify({ pid: process.pid, socket: path.join(unrelated, "vibest", "vibest.sock") }),
    )
    await fs.utimes(unrelated, oldAt, oldAt)
    const busy = path.join(tmp, "vbe-Busy01")
    const busySession = path.join(sessions, "vbe-Busy01")
    await touch(busy, oldAt)
    await touch(busySession, oldAt)
    await new Promise<void>((resolve) => server.listen(path.join(busySession, "herdr.sock"), () => resolve()))
    const ran: Array<string> = []
    await removeExpiredWorlds({
      tmpBase: tmp,
      sessionsDir: sessions,
      now,
      run: async (args) => {
        ran.push(args.join(" "))
      },
    })

    const exists = (file: string) =>
      fs.stat(file).then(
        () => true,
        () => false,
      )

    expect(await exists(path.join(tmp, "vbe-AbC123"))).toBe(false)
    expect(await exists(path.join(sessions, "vbe-AbC123"))).toBe(false)
    expect(await exists(path.join(sessions, "vbe-AbC123-inbox"))).toBe(false)
    expect(await exists(path.join(sessions, "vbe-OldOr1"))).toBe(false)
    expect(await exists(path.join(tmp, "vbe-XyZ789"))).toBe(true)
    expect(await exists(path.join(sessions, "vbe-XyZ789"))).toBe(true)
    expect(await exists(path.join(sessions, "vbe-NewOr1"))).toBe(true)
    expect(await exists(path.join(tmp, "vbe-not-a-world"))).toBe(true)
    expect(await exists(path.join(sessions, "vibest"))).toBe(true)
    expect(await exists(unrelated)).toBe(false)
    expect(process.kill(process.pid, 0)).toBe(true)
    expect(await exists(busy)).toBe(true)
    expect(await exists(busySession)).toBe(true)
    expect(ran).toContain("session stop vbe-AbC123")
    expect(ran).toContain("session stop vbe-AbC123-inbox")
    expect(ran).toContain("session stop vbe-Busy01")
    expect(
      ran.some((line) => line.includes("vibest") || line.includes("vbe-XyZ789") || line.includes("vbe-NewOr1")),
    ).toBe(false)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await fs.rm(tmp, { recursive: true, force: true })
  }
}, 30_000)

test("a teardown ends the world's recorded processes and those carrying its environment, and no bystander whose command line names the world", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-owners-test-"))
  const reapFile = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "vbe-owners-reap-")), "reap")
  const previous = process.env.VIBEST_REAP_FILE
  const log = path.join(root, "vibest", "vibestd.log")
  await fs.mkdir(path.dirname(log))
  await fs.writeFile(log, "")
  await fs.writeFile(reapFile, "")
  const { VIBEST_REAP_FILE: _, ...bystanderEnv } = process.env

  const bystander = childProcess.spawn("/bin/sh", ["-c", `tail -f ${log}; :`], {
    cwd: root,
    detached: true,
    stdio: "ignore",
    env: bystanderEnv,
  })

  const recorded = Bun.spawn(["sleep", "61"], { stdout: "ignore", stderr: "ignore" })

  const orphanOf = (command: string) =>
    Number(
      childProcess
        .spawnSync("/bin/sh", ["-c", `${command} >/dev/null 2>&1 & echo $!`, process.execPath], {
          encoding: "utf8",
          env: { ...bystanderEnv, VIBEST_HOME: path.join(root, "vibest") },
        })
        .stdout.trim(),
    )

  const orphan = orphanOf(`"$0" -e 'setTimeout(() => {}, 63_000)'`)
  const platformOrphan = orphanOf("sleep 64")

  try {
    expect(alive(orphan)).toBe(true)
    expect(alive(platformOrphan)).toBe(true)
    expect(await environmentOf(platformOrphan)).toEqual(process.platform === "linux" ? expect.any(Array) : undefined)
    process.env.VIBEST_REAP_FILE = reapFile
    note(recorded.pid, "sleep 61", root)

    await removeWorldDir(root)

    expect(alive(recorded.pid)).toBe(false)
    expect(alive(orphan)).toBe(false)
    expect(alive(platformOrphan)).toBe(process.platform !== "linux")
    expect(alive(bystander.pid!)).toBe(true)
  } finally {
    if (previous === undefined) delete process.env.VIBEST_REAP_FILE
    else process.env.VIBEST_REAP_FILE = previous

    if (alive(bystander.pid!)) process.kill(-bystander.pid!, "SIGKILL")

    for (const pid of [orphan, platformOrphan]) if (alive(pid)) process.kill(pid, "SIGKILL")
    recorded.kill()
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(path.dirname(reapFile), { recursive: true, force: true })
  }
}, 30_000)

test("World.stopServer signals the pid in vibestd.json only while it is the vibestd recorded there", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-reused-pid-"))
  const file = path.join(home, "vibestd.json")
  const other = Bun.spawn(["sleep", "62"], { stdout: "ignore", stderr: "ignore" })
  const world = Object.assign(Object.create(World.prototype) as World, { vibestHome: home })

  const record = (command: Array<string>, at: number) =>
    fs.writeFile(
      file,
      JSON.stringify({ pid: other.pid, socket: path.join(home, "vibest.sock"), command, startedAt: at }),
    )

  try {
    await record(["/opt/vibest/bin/vibest", "server"], Date.now())
    await world.stopServer()
    expect(alive(other.pid)).toBe(true)

    await record(["sleep", "62"], Date.now() - 60 * 60 * 1000)
    await world.stopServer()
    expect(alive(other.pid)).toBe(true)

    await record(["sleep", "62"], Date.now())
    await world.stopServer()
    expect(alive(other.pid)).toBe(false)
  } finally {
    other.kill()
    await fs.rm(home, { recursive: true, force: true })
  }
}, 30_000)

test("removeExpiredWorlds stops hc.sock inside expired worlds", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-hc-cleanup-"))
  const sessions = path.join(tmp, "sessions")
  await fs.mkdir(sessions)
  const now = Date.now()
  const oldAt = new Date(now - 2 * DAY_MS)
  const world = path.join(tmp, "vbe-HcOld1")
  await fs.mkdir(world, { recursive: true })
  const hcSock = path.join(world, "hc.sock")
  const hcServer = net.createServer()
  hcServer.unref()
  let closed = false

  const closeServer = () =>
    closed
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          closed = true
          hcServer.close(() => resolve())
        })

  try {
    await new Promise<void>((resolve) => hcServer.listen(hcSock, () => resolve()))
    await fs.utimes(world, oldAt, oldAt)

    const hcCalls: Array<{ args: ReadonlyArray<string>; socket: string | undefined }> = []
    await removeExpiredWorlds({
      tmpBase: tmp,
      sessionsDir: sessions,
      now,
      run: async () => undefined,
      runHc: async (args, env) => {
        hcCalls.push({ args, socket: env.HC_SOCKET })
        await closeServer()
      },
    })

    expect(hcCalls).toEqual([{ args: ["server", "stop"], socket: hcSock }])
    expect(
      await fs.stat(world).then(
        () => true,
        () => false,
      ),
    ).toBe(false)
  } finally {
    await closeServer()
    await fs.rm(tmp, { recursive: true, force: true })
  }
}, 15_000)

test("a teardown and the sweep never follow a link out of a world", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-link-cleanup-"))
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-link-outside-"))
  const sessions = path.join(tmp, "sessions")
  const world = path.join(tmp, "vbe-Link01")
  const oldAt = new Date(Date.now() - 2 * DAY_MS)
  const child = Bun.spawn(["sleep", "30"], { stdout: "ignore", stderr: "ignore" })
  const herdrSock = path.join(outside, "herdr", "sessions", "vibest", "herdr.sock")
  const hcSock = path.join(outside, "hc.sock")
  const vibestdJson = path.join(outside, "vibest", "vibestd.json")

  try {
    await fs.mkdir(sessions)
    await fs.mkdir(path.dirname(herdrSock), { recursive: true })
    await fs.mkdir(path.dirname(vibestdJson), { recursive: true })
    await fs.writeFile(herdrSock, "")
    await fs.writeFile(hcSock, "")
    await fs.writeFile(
      vibestdJson,
      JSON.stringify({
        pid: child.pid,
        socket: path.join(world, "config", "vibest", "vibest.sock"),
        command: ["sleep"],
      }),
    )
    await fs.mkdir(world)
    await fs.symlink(outside, path.join(world, "config"))
    await fs.utimes(world, oldAt, oldAt)

    const ran: Array<string> = []

    const record = async (args: ReadonlyArray<string>) => {
      ran.push(args.join(" "))
    }

    expect(await pathsNamed(world, "herdr.sock")).toEqual([])
    expect(await pathsNamed(world, "hc.sock")).toEqual([])
    expect(await pathsNamed(world, "vibestd.json")).toEqual([])
    await stopSocketsUnder(world, record)
    await stopHcSocketsUnder(world, record)
    await stopRecordedServer(world)
    await removeExpiredWorlds({ tmpBase: tmp, sessionsDir: sessions, run: record, runHc: record })

    expect(ran).toEqual([])
    expect(alive(child.pid)).toBe(true)

    for (const file of [herdrSock, hcSock, vibestdJson]) expect((await fs.stat(file)).isFile()).toBe(true)

    expect(
      await fs.lstat(world).then(
        () => true,
        () => false,
      ),
    ).toBe(false)
  } finally {
    child.kill()
    await fs.rm(tmp, { recursive: true, force: true })
    await fs.rm(outside, { recursive: true, force: true })
  }
}, 30_000)

test("startedMs reads a process's start time whatever the locale", () => {
  const previous = process.env.LC_ALL
  process.env.LC_ALL = "fr_FR.UTF-8"

  try {
    expect(Math.abs(startedMs(process.pid) - performance.timeOrigin)).toBeLessThan(5_000)
  } finally {
    if (previous === undefined) delete process.env.LC_ALL
    else process.env.LC_ALL = previous
  }
})
