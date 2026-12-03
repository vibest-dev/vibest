import fs from "node:fs/promises"
import path from "node:path"

import { checkout, compiled, expect, type World } from "../world.ts"

const outputOf = (r: { stdout: string; stderr: string }) => `${r.stdout}${r.stderr}`.replace(/\r/g, "")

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
  await fs.mkdir(path.dirname(bin), { recursive: true })
  await fs.mkdir(path.dirname(daemon), { recursive: true })

  const builtDaemon = await w.run(path.join(checkout, "packages", "cli"), [
    process.execPath,
    "script/build.ts",
    daemon,
    `bun-${process.platform}-${process.arch}`,
    "--no-bytecode",
    ...(options.harnessesDir !== undefined ? ["--prebuilt-harnesses", options.harnessesDir] : []),
  ])

  expect(builtDaemon.code === 0, `vibestd build exited ${builtDaemon.code}: ${outputOf(builtDaemon)}`)

  if (options.patchDaemon !== undefined) {
    const bytes = Buffer.from(await fs.readFile(daemon))
    options.patchDaemon(bytes)
    await fs.writeFile(daemon, bytes, { mode: 0o755 })
  } else {
    await fs.chmod(daemon, 0o755)
  }

  if (process.platform === "darwin") {
    const signed = await w.run(dir, ["codesign", "--force", "-s", "-", daemon])
    expect(signed.code === 0, `codesign: ${outputOf(signed)}`)
  }

  if (options.cli === undefined) {
    await fs.copyFile(compiled, bin)
    await fs.chmod(bin, 0o755)

    return bin
  }

  const cargo = Bun.which("cargo")

  const cargoTarget = process.env.CARGO_TARGET_DIR
    ? path.resolve(checkout, process.env.CARGO_TARGET_DIR)
    : path.join(checkout, "target")

  const builtCli = await w.run(checkout, [cargo ?? "cargo", "build", "--package", "vibest"], {
    env: {
      ...(cargo !== null && { PATH: `${path.dirname(cargo)}:${w.env().PATH}` }),
      ...(process.env.CARGO_TARGET_DIR !== undefined && { CARGO_TARGET_DIR: cargoTarget }),
      ...(process.env.CARGO_HOME !== undefined && { CARGO_HOME: process.env.CARGO_HOME }),
      ...(process.env.RUSTUP_HOME !== undefined && { RUSTUP_HOME: process.env.RUSTUP_HOME }),
      VIBEST_VERSION: options.cli.version,
      VIBEST_PROTOCOL: String(options.cli.protocol),
    },
    timeoutMs: 300_000,
  })

  expect(builtCli.code === 0, `vibest cli build exited ${builtCli.code}: ${outputOf(builtCli)}`)
  await fs.copyFile(path.join(cargoTarget, "debug", "vibest"), bin)
  await fs.chmod(bin, 0o755)

  return bin
}
