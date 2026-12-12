import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import util from "node:util"

const repoRoot = path.resolve(import.meta.dir, "..")
const packageDir = process.cwd()
const kind = path.basename(packageDir)

const { values } = util.parseArgs({
  args: process.argv.slice(2),
  options: { packs: { type: "string", default: "dist/npm" } },
})

const packsDir = path.resolve(packageDir, values.packs)
const publishedSchema = ["session", "plugin-public", "event", "public-event"]

const fail = (message: string): never => {
  console.error(`pack: ${message}`)
  process.exit(1)
}

const run = (argv: ReadonlyArray<string>, cwd: string) => {
  const result = Bun.spawnSync([...argv], { cwd, stdio: ["inherit", "inherit", "inherit"] })

  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1)
}

const walk = (dir: string, out: Array<string> = []): Array<string> => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile()) out.push(full)
  }

  return out
}

const compile = (dir: string, distDir: string, entry?: string) => {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-pack-"))
  const config = path.join(configDir, "tsconfig.json")

  fs.writeFileSync(
    config,
    JSON.stringify(
      {
        extends: path.join(dir, "tsconfig.json"),
        compilerOptions: {
          noEmit: false,
          declaration: true,
          declarationMap: false,
          sourceMap: false,
          incremental: false,
          skipLibCheck: true,
          rootDir: path.join(dir, "src"),
          outDir: distDir,
          rewriteRelativeImportExtensions: true,
        },
        include: [path.join(dir, entry ?? "src/**/*.ts")],
      },
      null,
      2,
    ),
  )

  try {
    run([path.join(repoRoot, "node_modules/.bin/tsc"), "-p", config], repoRoot)
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true })
  }
}

const rewriteDeclarationExtensions = (dir: string) => {
  for (const file of walk(dir)) {
    if (!file.endsWith(".d.ts")) continue
    const text = fs.readFileSync(file, "utf8")
    const next = text.replace(/(["'])(\.\.?\/[^"']+?)\.ts\1/g, "$1$2.js$1")

    if (next !== text) fs.writeFileSync(file, next)
  }
}

if (kind !== "schema" && kind !== "plugin") fail(`${packageDir} is not schema or plugin`)

const distDir = path.join(packageDir, "dist")

fs.rmSync(distDir, { recursive: true, force: true })

compile(packageDir, distDir, kind === "plugin" ? "src/public/index.ts" : undefined)

rewriteDeclarationExtensions(distDir)

const allowed = new Set(publishedSchema)

for (const file of walk(distDir)) {
  if (!file.endsWith(".js") && !file.endsWith(".d.ts")) continue
  const source = fs.readFileSync(file, "utf8")

  for (const match of source.matchAll(/@vibest\/schema\/([A-Za-z0-9-]+)/g))
    if (!allowed.has(match[1] ?? ""))
      fail(`${path.relative(packageDir, file)} imports unpublished @vibest/schema/${match[1]}`)
}

if (kind === "plugin")
  for (const leaked of ["builtin", "host.js", "host.d.ts", "testing.js", "testing.d.ts", "public/adapter.js", "schema"])
    if (fs.existsSync(path.join(distDir, leaked))) fail(`@vibest/plugin published ${leaked}`)

for (const name of publishedSchema)
  if (kind === "schema" && !fs.existsSync(path.join(distDir, `${name}.js`))) fail(`@vibest/schema did not emit ${name}`)

const staging = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-pack-npm-"))
const notice = path.join(packageDir, "NOTICE")
const borrowedNotice = !fs.existsSync(notice)

if (borrowedNotice) fs.copyFileSync(path.join(repoRoot, "NOTICE"), notice)

try {
  run(["pnpm", "pack", "--pack-destination", staging], packageDir)
  fs.mkdirSync(packsDir, { recursive: true })

  for (const name of fs.readdirSync(staging)) {
    if (!name.endsWith(".tgz")) continue
    fs.rmSync(path.join(packsDir, name), { force: true })
    fs.renameSync(path.join(staging, name), path.join(packsDir, name))
  }
} finally {
  if (borrowedNotice) fs.rmSync(notice, { force: true })
  fs.rmSync(staging, { recursive: true, force: true })
}
