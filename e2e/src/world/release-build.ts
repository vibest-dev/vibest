import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { detectPlatformTarget } from "@vibest/cli/platform-target"

import { checkout } from "../world.ts"

export const OLDER_VERSION = "0.0.2-beta.17"
export const NEWER_VERSION = "99.0.0"

const buildEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] =>
        e[1] !== undefined && !e[0].startsWith("VIBEST_") && !e[0].startsWith("TURBO_") && e[0] !== "CARGO_TARGET_DIR",
    ),
  )

export const THIS_COMMIT = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: checkout, env: buildEnv() })
  .stdout.toString()
  .trim()

const VERSIONED = ["packages", "skills", "tools/tsconfig", "tools/verify"]

const run = async (cwd: string, argv: ReadonlyArray<string>, env: Record<string, string>) => {
  const child = Bun.spawn([...argv], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })

  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  if (code !== 0) throw new Error(`${argv.join(" ")} in ${cwd} exited ${code}:\n${(err + out).slice(-4000)}`)
}

const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  )

const setVersion = async (source: string, version: string) => {
  const manifests = (
    await Promise.all(
      VERSIONED.map(async (top) => {
        const dir = path.join(source, top)

        if (await exists(path.join(dir, "package.json"))) return [path.join(dir, "package.json")]
        const children = await fs.readdir(dir, { withFileTypes: true })

        return children.filter((c) => c.isDirectory()).map((c) => path.join(dir, c.name, "package.json"))
      }),
    )
  ).flat()

  for (const manifest of manifests) {
    if (!(await exists(manifest))) continue
    const pkg = JSON.parse(await fs.readFile(manifest, "utf8")) as { version?: string }

    if (pkg.version === undefined) continue
    await fs.writeFile(manifest, `${JSON.stringify({ ...pkg, version }, null, 2)}\n`)
  }
}

const build = async (commit: string, version: string, into: string) => {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-e2e-release-building-"))
  const source = path.join(staging, "source")
  const out = path.join(staging, "out")
  const env = buildEnv()

  try {
    await fs.mkdir(source)
    await run(checkout, ["sh", "-c", 'git archive "$1" | tar -x -C "$2"', "sh", commit, source], env)
    await run(source, ["sh", "-c", "git init --quiet && git add --all"], env)
    await run(source, ["pnpm", "install", "--frozen-lockfile", "--prefer-offline"], env)
    await setVersion(source, version)
    await run(source, ["pnpm", "run", "build"], env)
    await run(
      path.join(source, "packages/cli"),
      [
        "bun",
        "script/pack.ts",
        "--target",
        detectPlatformTarget(),
        "--packs",
        path.join(out, "npm"),
        "--archives",
        path.join(out, "github"),
      ],
      env,
    )
    await fs.copyFile(path.join(source, "packages/cli/install.sh"), path.join(out, "github", "install.sh"))
    await fs.writeFile(path.join(out, "github", "version"), `${version}\n`)
    await run(path.join(out, "github"), ["sh", "-c", "shasum -a 256 vibest-*.tar.gz > SHA256SUMS"], env)
    await fs.rename(out, into).catch(async (error) => {
      if (!(await exists(into))) throw error
    })
  } finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}

const take = (lock: string) =>
  fs.writeFile(lock, String(process.pid), { flag: "wx" }).then(
    () => true,
    () => false,
  )

const UNWRITTEN_LOCK_GRACE_MS = 5000

const stale = async (lock: string) => {
  const pid = Number(await fs.readFile(lock, "utf8").catch(() => ""))

  if (!(pid > 0)) {
    const written = await fs.stat(lock).then(
      (stat) => stat.mtimeMs,
      () => Date.now(),
    )

    return Date.now() - written > UNWRITTEN_LOCK_GRACE_MS
  }

  try {
    return !process.kill(pid, 0)
  } catch {
    return true
  }
}

const once = async (dir: string, make: (into: string) => Promise<void>) => {
  const lock = `${dir}.lock`

  for (;;) {
    if (await exists(dir)) return dir

    if (await take(lock)) break

    if (await stale(lock)) await fs.rm(lock, { force: true })
    else await Bun.sleep(2000)
  }

  try {
    if (!(await exists(dir))) await make(dir)

    return dir
  } finally {
    await fs.rm(lock, { force: true })
  }
}

export const releaseBuild = (version: string, commit: string) =>
  once(path.join(os.tmpdir(), `vibest-e2e-release-${commit}-${version}`), (into) => build(commit, version, into))

const download = async (url: string, file: string) => {
  const response = await fetch(url)

  if (!response.ok) throw new Error(`GET ${url}: ${response.status}`)
  await Bun.write(file, response)
}

const published = async (version: string, into: string) => {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-e2e-release-downloading-"))
  const target = detectPlatformTarget()
  const assets = `https://github.com/vibest-dev/vibest/releases/download/v${version}`

  try {
    await Promise.all([
      ...["install.sh", "version", "SHA256SUMS", `vibest-${target}.tar.gz`].map((name) =>
        download(`${assets}/${name}`, path.join(staging, "github", name)),
      ),
      ...["cli", `cli-${target}`].map((name) =>
        download(
          `https://registry.npmjs.org/@vibest/${name}/-/${name}-${version}.tgz`,
          path.join(staging, "npm", `vibest-${name}-${version}.tgz`),
        ),
      ),
    ])
    await fs.rename(staging, into).catch(async (error) => {
      if (!(await exists(into))) throw error
    })
  } finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}

export const olderRelease = () =>
  once(path.join(os.tmpdir(), `vibest-e2e-release-published-${OLDER_VERSION}`), (into) =>
    published(OLDER_VERSION, into),
  )
