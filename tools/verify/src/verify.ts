import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { detectPlatformTarget } from "@vibest/cli/platform-target"

const root = path.resolve(import.meta.dirname, "../../..")
const noCache = process.argv.includes("--no-cache")
const flagSlots = new Set<number>()

const valueOf = (flag: string, what: string) => {
  const at = process.argv.indexOf(flag)

  if (at === -1) return undefined
  const value = process.argv[at + 1]

  if (value === undefined || value.startsWith("--")) {
    console.error(`${flag} takes ${what}`)
    process.exit(1)
  }

  flagSlots.add(at).add(at + 1)

  return value
}

const elsewhere = valueOf("--elsewhere", "check ids, comma-separated")
const keepArchive = valueOf("--keep-archive", "a directory")
const keptPacks = valueOf("--packs", "a directory")
const excludeArchive = valueOf("--exclude-archive", "target ids, comma-separated")
const STAGES = ["build", "typecheck", "test", "archive", "pack", "e2e"]
const stages = valueOf("--stage", `stage names from ${STAGES.join(", ")}, comma-separated`)?.split(",") ?? STAGES
const legs = valueOf("--leg", "curl, npm or curl,npm")?.split(",") ?? ["curl", "npm"]
const jobs = valueOf("--jobs", "a number of checks to run at once")
const shard = valueOf("--shard", "i/n, the i-th of n parts of the selected checks")
const unknown = [...stages.filter((s) => !STAGES.includes(s)), ...legs.filter((l) => l !== "curl" && l !== "npm")]

if (unknown.length) {
  console.error(`verify: unknown ${unknown.join(", ")}; stages: ${STAGES.join(", ")}; legs: curl, npm`)
  process.exit(1)
}

const has = (stage: string) => stages.includes(stage)
const curlLeg = has("e2e") && legs.includes("curl")
const npmLeg = has("e2e") && legs.includes("npm")
const only = process.argv.filter((a, i) => i >= 2 && a !== "--no-cache" && !flagSlots.has(i))

const NPM_CHECKS = [
  "D1",
  "H1",
  "H8",
  "I1",
  "I2",
  "I3",
  "I7",
  "I9",
  "I11",
  "S10-launch",
  "U1",
  "U2",
  "U12",
  "U18-npm",
  "U18-npm-prefix",
  "U18-pnpm",
  "U18-bun",
  "U20",
]

type Options = { cwd?: string; env?: NodeJS.ProcessEnv }

const gateEnv = noCache ? { ...process.env, TURBO_FORCE: "true" } : process.env

const writeAll = (stream: NodeJS.WriteStream, chunk: Buffer | string) =>
  new Promise<void>((resolve) => {
    stream.write(chunk, () => resolve())
  })

const run = (title: string, argv: ReadonlyArray<string>, options: Options = {}) =>
  new Promise<boolean>((resolve) => {
    const started = Date.now()

    const child = childProcess.spawn(argv[0]!, argv.slice(1), {
      cwd: options.cwd ?? root,
      env: options.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })

    const out: Array<Buffer> = []
    child.stdout.on("data", (b: Buffer) => out.push(b))
    child.stderr.on("data", (b: Buffer) => out.push(b))

    let settled = false

    const done = async (ok: boolean, why: string) => {
      if (settled) return
      settled = true

      const header = Buffer.from(`\n== verify: ${title} (${((Date.now() - started) / 1000).toFixed(1)} s)\n`)
      await writeAll(process.stdout, Buffer.concat([header, ...out]))

      if (!ok) await writeAll(process.stderr, `\nverify: ${title} failed (${why})\n`)
      resolve(ok)
    }

    child.on("error", (e) => void done(false, e.message))
    child.on("close", (code, signal) => void done(code === 0, `exit ${code ?? signal}`))
  })

const steps = async (list: ReadonlyArray<readonly [string, ReadonlyArray<string>, Options?]>) => {
  for (const [title, argv, options] of list) if (!(await run(title, argv, options))) return false

  return true
}

const all = async (legs: ReadonlyArray<Promise<boolean>>) => {
  if (!(await Promise.all(legs)).every(Boolean)) process.exit(1)
}

const target = detectPlatformTarget()
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-verify-"))
const release = keepArchive ? path.resolve(keepArchive) : path.join(dir, "release")
const curl = path.join(dir, "curl")
const packs = keptPacks ? path.resolve(keptPacks) : path.join(dir, "packs")
const npm = path.join(dir, "npm")

fs.mkdirSync(packs, { recursive: true })

const tarballsIn = (folder: string) =>
  fs
    .readdirSync(folder)
    .filter((f) => f.endsWith(".tgz"))
    .map((f) => path.join(folder, f))

const packedName = (tarball: string): string =>
  JSON.parse(childProcess.execFileSync("tar", ["-xzOf", tarball, "package/package.json"], { encoding: "utf8" })).name

const alreadyPacked = tarballsIn(packs).length > 0
const releasePack = keptPacks !== undefined && has("pack") && !alreadyPacked
const packAlsoBuildsArchives = releasePack && has("archive") && !curlLeg

type Step = readonly [string, ReadonlyArray<string>, Options?]

const archiveSteps: Array<Step> =
  has("archive") && !packAlsoBuildsArchives
    ? [
        [
          "build the release archive",
          ["bun", "script/build-archive.ts", target, release],
          { cwd: path.join(root, "packages/cli") },
        ],
      ]
    : []

const releases = path.join(dir, "releases")
const version: string = JSON.parse(fs.readFileSync(path.join(root, "packages/cli/package.json"), "utf8")).version

if (curlLeg) {
  fs.mkdirSync(path.join(releases, "latest", "download"), { recursive: true })
  fs.writeFileSync(path.join(releases, "latest", "download", "version"), `${version}\n`)
  fs.writeFileSync(`${releases}.atom`, `<link href="https://github.com/vibest-dev/vibest/releases/tag/v${version}"/>\n`)
}

const curlSteps: Array<Step> = curlLeg
  ? [
      ["SHA256SUMS", ["sh", "-c", "shasum -a 256 vibest-*.tar.gz > SHA256SUMS"], { cwd: release }],
      [
        "install.sh",
        [
          "sh",
          "-c",
          'curl -fsSL "$0" | sh -s -- "$@"',
          `file://${path.join(root, "packages/cli/install.sh")}`,
          "--from",
          release,
          "--root",
          curl,
          "--releases",
          `file://${releases}`,
        ],
      ],
    ]
  : []

if (curlLeg && !has("archive") && !fs.existsSync(path.join(release, `vibest-${target}.tar.gz`))) {
  console.error(`verify: ${release} holds no vibest-${target}.tar.gz to install`)
  process.exit(1)
}

if (has("build") && !(await run("build", ["pnpm", "run", "build"], { env: gateEnv }))) process.exit(1)

await all([
  ...(only.length === 0 && has("typecheck") ? [run("typecheck", ["pnpm", "run", "typecheck"], { env: gateEnv })] : []),
  ...(only.length === 0 && has("test") ? [run("test", ["pnpm", "run", "test"], { env: gateEnv })] : []),
  steps([...archiveSteps, ...curlSteps]),
  (async () => {
    if (has("pack") && !alreadyPacked) {
      const cliDist = path.join(root, "packages/cli/dist")

      for (const made of ["npm", "github"]) fs.rmSync(path.join(cliDist, made), { recursive: true, force: true })

      const cliPackArgs = [
        ...(releasePack ? ["--all"] : ["--target", target]),
        ...(packAlsoBuildsArchives ? ["--archives", "dist/github"] : []),
        ...(excludeArchive ? ["--exclude-archive", excludeArchive] : []),
      ]

      const pack = (pkg: string, args: ReadonlyArray<string>) =>
        run(`pack ${pkg}`, ["pnpm", "exec", "turbo", "run", "pack:npm", `--filter=${pkg}`, "--", ...args], {
          env: gateEnv,
        })

      if (!(await pack("@vibest/cli", cliPackArgs))) return false
      fs.cpSync(path.join(cliDist, "npm"), packs, { recursive: true })

      if (packAlsoBuildsArchives) fs.cpSync(path.join(cliDist, "github"), release, { recursive: true })

      if (releasePack) {
        const libraries = ["@vibest/schema", "@vibest/plugin"]

        if (
          !(await run(
            "pack libraries",
            ["pnpm", "exec", "turbo", "run", "pack:npm", ...libraries.flatMap((name) => ["--filter", name])],
            { env: gateEnv },
          ))
        )
          return false

        for (const name of libraries)
          fs.cpSync(path.join(root, "packages", name.slice("@vibest/".length), "dist/npm"), packs, { recursive: true })
      }
    }

    if (!npmLeg) return true
    const installed = new Set(["@vibest/cli", `@vibest/cli-${target}`])
    const tarballs = tarballsIn(packs).filter((t) => installed.has(packedName(t)))

    if (tarballs.length !== installed.size) {
      console.error(`verify: ${packs} does not hold exactly one tarball of each of ${[...installed].join(", ")}`)

      return false
    }

    return run(alreadyPacked ? `npm install (from ${packs})` : "npm install", [
      "npm",
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--prefix",
      npm,
      ...tarballs,
    ])
  })(),
])

const npmChecks = only.length > 0 ? only : NPM_CHECKS
const NPM_ONLY = ["U20"]

const e2e = (method: string, install: string, ids: ReadonlyArray<string>, away: ReadonlyArray<string>) =>
  run(
    `e2e on the ${method} install${ids === NPM_CHECKS ? ` (install and launch checks: ${ids.join(" ")})` : ""}`,
    [
      "bun",
      "e2e/src/main.ts",
      "--strict",
      ...(noCache ? ["--no-cache"] : []),
      ...(away.length > 0 ? ["--elsewhere", away.join(",")] : []),
      ...(jobs ? ["--jobs", jobs] : []),
      ...(shard ? ["--shard", shard] : []),
      ...ids,
    ],
    {
      env: { ...process.env, VIBEST_E2E_METHOD: method, VIBEST_E2E_INSTALL: install, VIBEST_E2E_PACKS: packs },
    },
  )

const [curlOk, npmOk] = await Promise.all([
  curlLeg ? e2e("curl", curl, only, [...(elsewhere ? elsewhere.split(",") : []), ...NPM_ONLY]) : true,
  npmLeg ? e2e("npm", npm, npmChecks, elsewhere ? elsewhere.split(",") : []) : true,
])

fs.rmSync(dir, { recursive: true, force: true })

const failedLegs = [...(curlOk ? [] : ["curl"]), ...(npmOk ? [] : ["npm"])]

if (failedLegs.length) {
  console.error(`\nverify: failed on the ${failedLegs.join(" and ")} install`)
  process.exit(1)
}

console.log(
  `\nverify: passed.${elsewhere ? ` Not run (left out with --elsewhere): ${elsewhere.split(",").join(" ")}.` : ""}`,
)
