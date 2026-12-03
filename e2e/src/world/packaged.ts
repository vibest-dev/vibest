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

const buildCli = async (bin: string) => {
  await fs.mkdir(path.dirname(bin), { recursive: true })
  await fs.copyFile(compiled, bin)
  await fs.chmod(bin, 0o755)
}

export const buildPackagedVibest = async (
  w: World,
  dir: string,
  options: {
    readonly harnessesDir?: string
    readonly patchDaemon?: (bytes: Buffer) => void
  } = {},
) => {
  const bin = path.join(dir, "bin", "vibest")
  const daemon = path.join(dir, "libexec", "vibestd")

  await Promise.all([
    buildDaemon(w, dir, daemon, options.harnessesDir ?? harnesses, options.patchDaemon),
    buildCli(bin),
  ])

  return bin
}
