import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import util from "node:util"

import { Schema } from "effect"

const repoRoot = path.resolve(import.meta.dir, "..")
const packageDir = process.cwd()

const { values } = util.parseArgs({
  args: process.argv.slice(2),
  options: { packs: { type: "string", default: "dist/npm" } },
})

const packsDir = path.resolve(packageDir, values.packs)

const publishedSchema = ["session", "plugin-context", "event", "subscription"] as const

const hiddenPluginExports = ["./builtin", "./builtin/launch", "./host", "./public/adapter", "./testing", "./fakes/*"]

const StringMap = Schema.Record(Schema.String, Schema.String)

const Manifest = Schema.Struct({
  name: Schema.String,
  version: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  license: Schema.optional(Schema.String),
  repository: Schema.optional(
    Schema.Struct({
      type: Schema.String,
      url: Schema.String,
      directory: Schema.optional(Schema.String),
    }),
  ),
  type: Schema.optional(Schema.String),
  exports: Schema.optional(StringMap),
  dependencies: Schema.optional(StringMap),
  optionalDependencies: Schema.optional(StringMap),
  peerDependencies: Schema.optional(StringMap),
})

type Manifest = typeof Manifest.Type

const decodeManifest = Schema.decodeUnknownSync(Manifest)

const readJson = (file: string) => decodeManifest(JSON.parse(fs.readFileSync(file, "utf8")))

const fail = (message: string): never => {
  console.error(`pack: ${message}`)
  process.exit(1)
}

const run = (argv: ReadonlyArray<string>, cwd: string) => {
  const result = Bun.spawnSync([...argv], { cwd, stdio: ["inherit", "inherit", "inherit"] })

  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1)
}

const workspaceVersions = () => {
  const versions = new Map<string, string>()

  for (const dir of fs.readdirSync(path.join(repoRoot, "packages"))) {
    const file = path.join(repoRoot, "packages", dir, "package.json")

    if (!fs.existsSync(file)) continue
    const manifest = readJson(file)

    if (manifest.version) versions.set(manifest.name, manifest.version)
  }

  return versions
}

const catalogVersion = (key: string) => {
  const lines = fs.readFileSync(path.join(repoRoot, "pnpm-workspace.yaml"), "utf8").split("\n")
  const start = lines.indexOf("catalog:")

  if (start < 0) fail("pnpm-workspace.yaml has no catalog")

  for (const line of lines.slice(start + 1)) {
    if (line !== "" && !line.startsWith(" ")) break
    const match = /^ {2}(?:"([^"]+)"|([^:]+)): (.+)$/.exec(line)

    if (match === null) continue
    const name = match[1] ?? match[2]
    const value = match[3]?.replaceAll(/^"|"$/g, "")

    if (name === key && value !== undefined && value !== "") return value
  }

  return fail(`catalog has no ${key}`)
}

const exactVersion = (name: string, spec: string, self: string, workspaces: ReadonlyMap<string, string>) => {
  if (spec.startsWith("workspace:")) {
    const version = workspaces.get(name)

    if (version === undefined) fail(`${name} is not a versioned workspace package`)

    if (name.startsWith("@vibest/") && version !== self) fail(`${name} is ${version}, not ${self}`)

    return version
  }

  if (spec === "catalog:" || spec.startsWith("catalog:")) {
    const key = spec === "catalog:" ? name : spec.slice("catalog:".length)
    const version = catalogVersion(key)

    if (/^[\^~*]/.test(version) || version.includes("workspace:") || version.includes("catalog:"))
      fail(`catalog ${key} is ${version}, not an exact version`)

    return version
  }

  if (/^[\^~*]/.test(spec) || spec.includes("workspace:") || spec.includes("catalog:"))
    fail(`${name} depends on ${spec}, not an exact version`)

  return spec
}

const exactDeps = (
  deps: Readonly<Record<string, string>> | undefined,
  self: string,
  workspaces: ReadonlyMap<string, string>,
) => {
  if (deps === undefined) return undefined

  const exact = Object.fromEntries(
    Object.entries(deps).map(([name, spec]) => [name, exactVersion(name, spec, self, workspaces)]),
  )

  return Object.keys(exact).length === 0 ? undefined : exact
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

const schemaExports = () =>
  Object.fromEntries(
    publishedSchema.map((name) => [`./${name}`, { types: `./dist/${name}.d.ts`, import: `./dist/${name}.js` }]),
  )

const pluginExports = (manifest: Manifest) => {
  const target = manifest.exports?.["."]

  if (target !== "./src/public/index.ts") fail("@vibest/plugin entry is not ./src/public/index.ts")

  return {
    ".": { types: "./dist/public/index.d.ts", import: "./dist/public/index.js" },
    ...Object.fromEntries(hiddenPluginExports.map((key) => [key, null])),
  }
}

const publicSchema = new Set<string>(publishedSchema)

const declarationName = (specifier: string) => {
  const match = /^\.\/([A-Za-z0-9-]+)\.js$/.exec(specifier)

  return match?.[1]
}

const linkInternalDeclarations = (pluginDist: string, schemaDist: string) => {
  const internal = path.join(pluginDist, "schema")
  const copied = new Set<string>()
  const queue: Array<string> = []

  const enqueue = (name: string | undefined) => {
    if (name === undefined || publicSchema.has(name) || copied.has(name)) return
    copied.add(name)
    queue.push(name)
  }

  const retarget = (text: string) =>
    text.replace(/(["'])\.\/([A-Za-z0-9-]+)\.js\1/g, (full, quote: string, name: string) => {
      if (!publicSchema.has(name)) enqueue(name)

      return publicSchema.has(name) ? `${quote}@vibest/schema/${name}${quote}` : full
    })

  for (const file of walk(pluginDist)) {
    if (!file.endsWith(".d.ts")) continue
    const text = fs.readFileSync(file, "utf8")

    for (const match of text.matchAll(/@vibest\/schema\/([A-Za-z0-9-]+)/g)) enqueue(match[1])
  }

  fs.mkdirSync(internal, { recursive: true })

  while (queue.length > 0) {
    const name = queue.pop()!

    const source = path.join(schemaDist, `${name}.d.ts`)

    if (!fs.existsSync(source)) fail(`@vibest/schema emitted no declaration for ${name}`)
    const text = retarget(fs.readFileSync(source, "utf8"))

    for (const match of text.matchAll(/["'](\.\/[^"']+)["']/g)) enqueue(declarationName(match[1] ?? ""))
    fs.writeFileSync(path.join(internal, `${name}.d.ts`), text)
  }

  for (const file of walk(pluginDist)) {
    if (!file.endsWith(".d.ts") || file.startsWith(internal + path.sep)) continue

    const next = fs.readFileSync(file, "utf8").replace(/@vibest\/schema\/([A-Za-z0-9-]+)/g, (full, name: string) => {
      if (publicSchema.has(name)) return full
      const rel = path.relative(path.dirname(file), path.join(internal, name)).split(path.sep).join("/")

      return `${rel.startsWith(".") ? rel : `./${rel}`}.js`
    })

    fs.writeFileSync(file, next)
  }

  for (const file of walk(pluginDist)) {
    if (!file.endsWith(".js")) continue
    const text = fs.readFileSync(file, "utf8")

    for (const match of text.matchAll(/@vibest\/schema\/([A-Za-z0-9-]+)/g))
      if (!publicSchema.has(match[1]))
        fail(`${path.relative(pluginDist, file)} imports unpublished @vibest/schema/${match[1]}`)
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

const walk = (dir: string, out: Array<string> = []): Array<string> => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile()) out.push(full)
  }

  return out
}

const pkg = readJson(path.join(packageDir, "package.json"))

if (pkg.name !== "@vibest/schema" && pkg.name !== "@vibest/plugin") fail(`${pkg.name} is not packed by this script`)

if (!pkg.version) fail(`${pkg.name} has no version`)

const distDir = path.join(packageDir, "dist")

fs.rmSync(distDir, { recursive: true, force: true })

fs.mkdirSync(packsDir, { recursive: true })

compile(packageDir, distDir, pkg.name === "@vibest/plugin" ? "src/public/index.ts" : undefined)

rewriteDeclarationExtensions(distDir)

if (pkg.name === "@vibest/plugin") {
  const schemaOut = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-schema-types-"))

  try {
    compile(path.join(repoRoot, "packages/schema"), schemaOut)
    rewriteDeclarationExtensions(schemaOut)
    linkInternalDeclarations(distDir, schemaOut)
    rewriteDeclarationExtensions(distDir)
  } finally {
    fs.rmSync(schemaOut, { recursive: true, force: true })
  }

  for (const leaked of [
    "builtin",
    "host.js",
    "host.d.ts",
    "testing.js",
    "testing.d.ts",
    "public/adapter.js",
    "_schema",
  ])
    if (fs.existsSync(path.join(distDir, leaked))) fail(`@vibest/plugin published ${leaked}`)
}

for (const name of publishedSchema)
  if (pkg.name === "@vibest/schema" && !fs.existsSync(path.join(distDir, `${name}.js`)))
    fail(`@vibest/schema did not emit ${name}`)

const workspaces = workspaceVersions()
const staged = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-pack-stage-"))

try {
  const files = ["dist"]
  fs.cpSync(distDir, path.join(staged, "dist"), { recursive: true })

  const copy = (from: string, name: string) => {
    fs.copyFileSync(from, path.join(staged, name))
    files.push(name)
  }

  copy(
    fs.existsSync(path.join(packageDir, "LICENSE")) ? path.join(packageDir, "LICENSE") : path.join(repoRoot, "LICENSE"),
    "LICENSE",
  )
  copy(path.join(repoRoot, "NOTICE"), "NOTICE")

  if (fs.existsSync(path.join(packageDir, "README.md"))) copy(path.join(packageDir, "README.md"), "README.md")

  const dependencies = exactDeps(pkg.dependencies, pkg.version, workspaces)
  const peerDependencies = exactDeps(pkg.peerDependencies, pkg.version, workspaces)

  const packed = {
    name: pkg.name,
    version: pkg.version,
    license: pkg.license,
    repository: pkg.repository ?? { type: "git", url: "git+https://github.com/vibest-dev/vibest.git" },
    type: "module",
    files,
    exports: pkg.name === "@vibest/schema" ? schemaExports() : pluginExports(pkg),
    publishConfig: { access: "public" },
  }

  if (pkg.description !== undefined) Object.assign(packed, { description: pkg.description })

  if (dependencies !== undefined) Object.assign(packed, { dependencies })

  if (peerDependencies !== undefined) Object.assign(packed, { peerDependencies })

  fs.writeFileSync(path.join(staged, "package.json"), `${JSON.stringify(packed, null, 2)}\n`)
  run(["pnpm", "pack", "--pack-destination", packsDir], staged)
} finally {
  fs.rmSync(staged, { recursive: true, force: true })
}
