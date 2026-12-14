import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

const src = path.resolve(import.meta.dirname, "..")

const TOOLS = [
  ["herdr", "--version"],
  ["hc", "--version"],
  ["claude", "--version"],
  ["pi", "--version"],
  ["opencode", "--version"],
  ["bun", "--version"],
  ["node", "--version"],
]

const sha = (...parts: ReadonlyArray<string | Uint8Array>) => {
  const h = crypto.createHash("sha256")

  for (const p of parts) h.update(p).update("\0")

  return h.digest("hex")
}

const tree = async (root: string, skip: (rel: string) => boolean = () => false) => {
  const files = (await fs.readdir(root, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)))
    .filter((rel) => !skip(rel))
    .sort()

  return sha(...(await Promise.all(files.map(async (rel) => sha(rel, await fs.readFile(path.join(root, rel)))))))
}

const version = async (argv: ReadonlyArray<string>, env: Record<string, string>) => {
  const bin = Bun.which(argv[0]!, { PATH: env.PATH ?? "" })

  if (bin === null) return `${argv[0]} missing`
  const p = Bun.spawn([bin, ...argv.slice(1)], { env, stdout: "pipe", stderr: "pipe", stdin: "ignore" })
  const [out] = await Promise.all([new Response(p.stdout).text(), p.exited])

  return `${argv[0]} ${out.match(/\d+\.\d+\.\d+[\w.+-]*/)?.[0] ?? out.trim()}`
}

const scanner = new Bun.Transpiler({ loader: "ts", target: "bun" })

const sourceImports = (text: string) => {
  const imports = new Set(scanner.scan(text).imports.map((item) => item.path))
  const typeDeclarations = /(?:^|;)\s*(?:import|export)\s+(?:type\b|\{\s*type\b)[^"';`]*?\bfrom\s*["']([^"']+)["']/gm
  const typeQueries = /\bimport\s*\(\s*["']([^"']+)["']/g

  for (const pattern of [typeDeclarations, typeQueries])
    for (const match of text.matchAll(pattern)) imports.add(match[1]!)

  return imports
}

export type Sources = readonly [string, ...Array<string>]

export const scenario = async (...sources: Sources) => {
  const files = new Map<string, Buffer>()

  const visit = async (source: string): Promise<void> => {
    if (files.has(source)) return
    const contents = await fs.readFile(source)
    files.set(source, contents)

    if (!/\.[cm]?[jt]s$/.test(source)) return

    for (const specifier of sourceImports(contents.toString())) {
      if (!/^(?:\.{1,2}\/|@vibest\/|#)/.test(specifier)) continue
      await visit(Bun.resolveSync(specifier, path.dirname(source)))
    }
  }

  for (const source of sources) await visit(source)
  const sorted = [...files.keys()].sort()
  const root = path.dirname(sources[0])

  return sha(...sorted.map((f) => path.relative(root, f)), ...sorted.map((f) => files.get(f)!))
}

const writtenByHarness = (rel: string) => /^claude\/(tsconfig\.json$|\.claude-plugin\/types\/)/.test(rel)

const stablePath = (p: string) => p.replace(/fnm_multishells\/[^/:]+/g, "fnm_multishells")

export const cacheKeys = async (o: {
  readonly login: Readonly<Record<string, string>>
  readonly binaries: ReadonlyArray<string>
  readonly harnesses: string
  readonly method: string
  readonly userFiles: Record<string, string>
}) => {
  const env = o.login

  const [binaries, harnesses, runner, reaper, versions] = await Promise.all([
    Promise.all(
      [...new Set(o.binaries)].map((file) =>
        Bun.file(file)
          .arrayBuffer()
          .then((b) => sha(new Uint8Array(b))),
      ),
    ),
    tree(o.harnesses, writtenByHarness),
    tree(src, (rel) => rel.startsWith("scenarios/")),
    scenario(require.resolve("@vibest/vitest/reap")),
    Promise.all(TOOLS.map((argv) => version(argv, env))),
  ])

  const base = sha(
    ...binaries,
    harnesses,
    runner,
    reaper,
    ...versions,
    o.method,
    JSON.stringify(o.userFiles),
    stablePath(env.PATH ?? ""),
  )

  const areas = new Map<Sources, Promise<string>>()

  return (sources: Sources, id: string) => {
    if (!areas.has(sources)) areas.set(sources, scenario(...sources))

    return areas.get(sources)!.then((digest) => sha(base, digest, id))
  }
}

export const cached = (key: string, dir: string) =>
  fs.stat(path.join(dir, key)).then(
    () => true,
    () => false,
  )

export const rememberPasses = async (
  passes: ReadonlyArray<{ readonly key: string; readonly id: string }>,
  invariants: ReadonlyArray<string>,
  into: string,
) => {
  if (invariants.length > 0) return
  await fs.mkdir(into, { recursive: true })

  for (const { key, id } of passes) await fs.writeFile(path.join(into, key), `${id}\n`)
}
