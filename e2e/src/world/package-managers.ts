import fs from "node:fs/promises"
import path from "node:path"

import { detectPlatformTarget, PLATFORM_TARGETS } from "@vibest/cli/platform-target"

import { buildVersion, expect, Skip, type World } from "../world.ts"

const out = (r: { stdout: string; stderr: string }) => `${r.stdout}${r.stderr}`.replace(/\r/g, "")

type Manifest = {
  readonly name: string
  readonly version: string
  readonly os?: ReadonlyArray<string>
  readonly cpu?: ReadonlyArray<string>
  readonly libc?: ReadonlyArray<string> | undefined
}

type Dist = { readonly tarball: string; readonly integrity?: string }

type Packument = { name: string; "dist-tags": { latest: string }; versions: Record<string, Manifest & { dist: Dist }> }

export const packageRegistry = async (dirs: ReadonlyArray<string>, latest: string) => {
  const packuments = new Map<string, Packument>()
  const tarballs = new Map<string, string>()
  const asked: Array<string> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const at = decodeURIComponent(new URL(req.url).pathname)
      asked.push(at)

      if (at === "/-/package/@vibest/cli/dist-tags") return Response.json({ latest, beta: latest })
      const tarball = tarballs.get(at)

      if (tarball !== undefined) return new Response(Bun.file(tarball))
      const packument = packuments.get(at.slice(1).toLowerCase())

      return packument === undefined ? Response.json({}, { status: 404 }) : Response.json(packument)
    },
  })

  const url = `http://127.0.0.1:${server.port}`

  const publish = (manifest: Manifest, dist: Dist) => {
    const packument = packuments.get(manifest.name) ?? {
      name: manifest.name,
      "dist-tags": { latest: manifest.version },
      versions: {},
    }

    packument.versions[manifest.version] = { ...manifest, dist }
    packument["dist-tags"].latest = latest in packument.versions ? latest : manifest.version
    packuments.set(manifest.name, packument)
  }

  for (const dir of dirs)
    for (const name of (await fs.readdir(dir)).filter((f) => /^vibest-cli-.*\.tgz$/.test(f))) {
      const file = path.join(dir, name)
      const listed = Bun.spawnSync(["tar", "-xzOf", file, "package/package.json"])
      const manifest = JSON.parse(listed.stdout.toString()) as Manifest
      const at = `/tarballs/${manifest.version}/${name}`
      tarballs.set(at, file)
      const integrity = new Bun.CryptoHasher("sha512").update(await Bun.file(file).arrayBuffer()).digest("base64")
      publish(manifest, { tarball: `${url}${at}`, integrity: `sha512-${integrity}` })
    }

  for (const version of Object.keys(packuments.get("@vibest/cli")?.versions ?? {}))
    for (const target of PLATFORM_TARGETS) {
      const name = `@vibest/cli-${target.id}`

      const libc = target.libc === undefined ? undefined : [target.libc]
      const other: Manifest = { name, version, os: [target.os], cpu: [target.cpu], libc }

      if (packuments.get(name)?.versions[version] === undefined)
        publish(other, { tarball: `${url}/tarballs/${version}/missing.tgz` })
    }

  return { url, asked, stop: () => server.stop(true) }
}

type Installed = { link: string; env: Record<string, string> }

const execPrefix = async (w: World) => {
  const node = await w.run(w.root, ["node", "-p", "process.execPath"])
  expect(node.code === 0, `node -p process.execPath: ${out(node)}`)

  return path.dirname(path.dirname(node.stdout.trim()))
}

type Installer = (w: World, root: string, registry: string, version?: string) => Promise<Installed>

export const runnerDir = (tool: string) => path.dirname(Bun.which(tool)!)

export const installers = {
  npm: async (w, root, registry) => {
    const system = await execPrefix(w)
    const npmPackage = path.join(system, "lib", "node_modules", "npm")

    if (
      !(await fs.access(npmPackage).then(
        () => true,
        () => false,
      ))
    )
      throw new Skip(`${system} is not a node install with its own npm`)
    const prefix = path.join(root, "node")
    await fs.mkdir(path.join(prefix, "bin"), { recursive: true })
    await fs.copyFile(path.join(system, "bin", "node"), path.join(prefix, "bin", "node"), fs.constants.COPYFILE_FICLONE)
    await fs.cp(npmPackage, path.join(prefix, "lib", "node_modules", "npm"), { recursive: true })
    await fs.symlink("../lib/node_modules/npm/bin/npm-cli.js", path.join(prefix, "bin", "npm"))
    await fs.writeFile(path.join(root, "npmrc"), "")

    const env = {
      PATH: `${path.join(prefix, "bin")}:${w.env().PATH}`,
      NPM_CONFIG_USERCONFIG: path.join(root, "npmrc"),
      npm_config_cache: path.join(root, "npm-cache"),
      npm_config_registry: registry,
    }

    await managerRun(w, root, env, ["npm", "install", "-g", "--no-audit", "--no-fund", `@vibest/cli@${buildVersion}`])

    return { link: path.join(prefix, "bin", "vibest"), env }
  },
  "npm-prefix": async (w, root, registry) => {
    const prefix = path.join(root, "npm-global")
    await fs.writeFile(path.join(root, "npmrc"), "")

    const env = {
      PATH: [path.join(prefix, "bin"), runnerDir("npm"), w.env().PATH].join(":"),
      NPM_CONFIG_USERCONFIG: path.join(root, "npmrc"),
      npm_config_cache: path.join(root, "npm-cache"),
      npm_config_registry: registry,
    }

    await managerRun(w, root, env, ["npm", "config", "set", "prefix", prefix])
    await managerRun(w, root, env, ["npm", "install", "-g", "--no-audit", "--no-fund", `@vibest/cli@${buildVersion}`])

    return { link: path.join(prefix, "bin", "vibest"), env }
  },
  pnpm: async (w, root, registry) => {
    const home = path.join(root, "pnpm")
    await fs.writeFile(path.join(root, "npmrc"), "")

    const env = {
      PNPM_HOME: home,
      PATH: [path.join(home, "bin"), runnerDir("pnpm"), w.env().PATH].join(":"),
      NPM_CONFIG_USERCONFIG: path.join(root, "npmrc"),
      pnpm_config_store_dir: path.join(root, "pnpm-store"),
      pnpm_config_registry: registry,
      npm_config_registry: registry,
    }

    await managerRun(w, root, env, ["pnpm", "add", "-g", `@vibest/cli@${buildVersion}`])

    return { link: path.join(home, "bin", "vibest"), env }
  },
  bun: async (w, root, registry, version = buildVersion) => {
    const home = path.join(root, "bun")

    const env = {
      BUN_INSTALL: home,
      BUN_INSTALL_CACHE_DIR: path.join(root, "bun-cache"),
      PATH: [path.join(home, "bin"), runnerDir("bun"), w.env().PATH].join(":"),
      npm_config_registry: registry,
      BUN_CONFIG_REGISTRY: registry,
    }

    await managerRun(w, root, env, [
      "bun",
      "add",
      "-g",
      `@vibest/cli@${version}`,
      `@vibest/cli-${detectPlatformTarget()}@${version}`,
    ])

    return { link: path.join(home, "bin", "vibest"), env }
  },
} satisfies Record<string, Installer>

const managerRun = async (w: World, root: string, env: Record<string, string>, argv: ReadonlyArray<string>) => {
  const ran = await w.run(root, argv, { env, timeoutMs: 180_000 })
  expect(ran.code === 0, `${argv.join(" ")} exited ${ran.code}: ${out(ran)}`)
}
