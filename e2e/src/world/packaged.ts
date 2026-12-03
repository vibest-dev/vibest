import fs from "node:fs/promises"
import path from "node:path"

import { checkout, compiled, expect, harnesses, type World } from "../world.ts"

const outputOf = (r: { stdout: string; stderr: string }) => `${r.stdout}${r.stderr}`.replace(/\r/g, "")

const buildDaemon = async (
  w: World,
  dir: string,
  daemon: string,
  harnessesDir: string,
  patchDaemon?: (bytes: Buffer) => void,
) => {
  const built = await w.run(path.join(checkout, "packages", "cli"), [
    process.execPath,
    "script/build.ts",
    daemon,
    `bun-${process.platform}-${process.arch}`,
    "--no-bytecode",
    "--prebuilt-harnesses",
    harnessesDir,
  ])

  expect(built.code === 0, `vibestd build exited ${built.code}: ${outputOf(built)}`)

  if (patchDaemon !== undefined) {
    const bytes = Buffer.from(await fs.readFile(daemon))
    patchDaemon(bytes)
    await fs.writeFile(daemon, bytes)
  }

  await fs.chmod(daemon, 0o755)

  if (process.platform === "darwin") {
    const signed = await w.run(dir, ["codesign", "--force", "-s", "-", daemon])
    expect(signed.code === 0, `codesign: ${outputOf(signed)}`)
  }
}

const buildCli = async (w: World, bin: string, cli?: { readonly version: string; readonly protocol: number }) => {
  await fs.mkdir(path.dirname(bin), { recursive: true })

  if (cli === undefined) {
    await fs.copyFile(compiled, bin)
    await fs.chmod(bin, 0o755)

    return
  }

  const cargo = Bun.which("cargo")

  const baseTarget = process.env.CARGO_TARGET_DIR
    ? path.resolve(checkout, process.env.CARGO_TARGET_DIR)
    : path.join(checkout, "target")

  const cliTarget = path.join(baseTarget, "e2e-cli", `${cli.version.replace(/[^a-zA-Z0-9._-]/g, "_")}-p${cli.protocol}`)

  const built = await w.run(checkout, [cargo ?? "cargo", "build", "--package", "vibest"], {
    env: {
      ...(cargo !== null && { PATH: `${path.dirname(cargo)}:${w.env().PATH}` }),
      CARGO_TARGET_DIR: cliTarget,
      ...(process.env.CARGO_HOME !== undefined && { CARGO_HOME: process.env.CARGO_HOME }),
      ...(process.env.RUSTUP_HOME !== undefined && { RUSTUP_HOME: process.env.RUSTUP_HOME }),
      VIBEST_VERSION: cli.version,
      VIBEST_PROTOCOL: String(cli.protocol),
    },
    timeoutMs: 300_000,
  })

  expect(built.code === 0, `vibest cli build exited ${built.code}: ${outputOf(built)}`)
  await fs.copyFile(path.join(cliTarget, "debug", "vibest"), bin)
  await fs.chmod(bin, 0o755)
}

export const buildPackagedVibest = async (
  w: World,
  dir: string,
  options: {
    readonly harnessesDir?: string
    readonly patchDaemon?: (bytes: Buffer) => void
    readonly cli?: { readonly version: string; readonly protocol: number }
  } = {},
) => {
  const bin = path.join(dir, "bin", "vibest")
  const daemon = path.join(dir, "libexec", "vibestd")

  await Promise.all([
    buildDaemon(w, dir, daemon, options.harnessesDir ?? harnesses, options.patchDaemon),
    buildCli(w, bin, options.cli),
  ])

  return bin
}
