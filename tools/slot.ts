import childProcess from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const root = path.join(import.meta.dirname, "..")

const slots = path.join(
  childProcess
    .spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root })
    .stdout.toString()
    .trim() || path.join(root, ".git"),
  "vibest-slots",
)

const cpus = os.availableParallelism()
export const machineSlots = Math.max(2, cpus - 2)
const loadAdmitsMore = () => os.loadavg()[0]! < cpus

const GRACE_MS = 5_000

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

const ownerAlive = (text: string) => {
  const pid = Number(text.split(" ")[0])

  return Number.isInteger(pid) && pid > 0 && alive(pid)
}

const held = async (dir: string) => {
  const owners: Array<string> = []

  for (const name of await fs.readdir(dir).catch((): Array<string> => [])) {
    if (name.startsWith(".")) continue
    const file = path.join(dir, name)
    const seen = await fs.stat(file).catch(() => undefined)

    if (seen === undefined) continue
    const owner = await fs.readFile(file, "utf8").catch(() => "")

    if (ownerAlive(owner) || Date.now() - seen.mtimeMs < GRACE_MS) {
      owners.push(owner)
      continue
    }

    const tomb = path.join(dir, `.stale-${process.pid}-${crypto.randomUUID()}`)

    if (
      !(await fs.rename(file, tomb).then(
        () => true,
        () => false,
      ))
    )
      continue

    if ((await fs.stat(tomb)).ino !== seen.ino) await fs.link(tomb, file).catch(() => undefined)
    await fs.rm(tomb, { force: true })
  }

  return owners
}

const claim = async (dir: string, name: string, owner: string) => {
  const draft = path.join(dir, `.claim-${process.pid}-${crypto.randomUUID()}`)
  await fs.writeFile(draft, owner)

  try {
    return await fs.link(draft, path.join(dir, name)).then(
      () => true,
      () => false,
    )
  } finally {
    await fs.rm(draft, { force: true })
  }
}

export const acquire = async (
  id: string,
  gated: boolean,
  dir = slots,
  cap = machineSlots,
  admitsMore = loadAdmitsMore,
): Promise<() => Promise<void>> => {
  await fs.mkdir(dir, { recursive: true })

  for (let told = false; ; told = true) {
    const owners = await held(dir)
    const busy = owners.length

    if (!gated || busy === 0 || (busy < cap && admitsMore()))
      for (let k = 0; k <= busy; k++)
        if (await claim(dir, String(k), `${process.pid} ${id}`))
          return () => fs.rm(path.join(dir, String(k)), { force: true })

    if (!told)
      process.stderr.write(
        `waiting for a machine slot for ${id}: ${busy} of ${cap} held, load ${os.loadavg()[0]!.toFixed(1)} on ${cpus} cores; held by:\n${owners.map((owner) => `  ${owner}\n`).join("")}`,
      )
    await Bun.sleep(250)
  }
}

if (import.meta.main) {
  const command = process.argv.slice(2).join(" ")

  const release = process.env.VIBEST_SLOT
    ? async () => {}
    : await acquire(`${path.relative(root, process.cwd()) || "."}: ${command}`, true)

  const child = childProcess.spawn("sh", ["-c", command], {
    stdio: "inherit",
    env: { ...process.env, VIBEST_SLOT: "held" },
  })

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal))

  const code = await new Promise<number>((resolve) =>
    child.on("exit", (exit, signal) => resolve(exit ?? 128 + os.constants.signals[signal!])),
  )

  await release()
  process.exit(code)
}
