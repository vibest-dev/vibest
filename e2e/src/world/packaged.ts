import fs from "node:fs/promises"
import path from "node:path"

import { directory } from "@vibest/cli/workspace"

import { compiled, expect, harnesses, type World } from "../world.ts"

const outputOf = (r: { stdout: string; stderr: string }) => `${r.stdout}${r.stderr}`.replace(/\r/g, "")

const buildServer = async (
  w: World,
  dir: string,
  vibestd: string,
  harnessesDir: string,
  patchServer?: (bytes: Buffer) => void,
) => {
  const built = await w.run(directory, [
    process.execPath,
    require.resolve("@vibest/cli/build"),
    vibestd,
    `bun-${process.platform}-${process.arch}`,
    "--no-bytecode",
    "--prebuilt-harnesses",
    harnessesDir,
  ])

  expect(built.code === 0, `vibestd build exited ${built.code}: ${outputOf(built)}`)

  if (patchServer !== undefined) {
    const bytes = Buffer.from(await fs.readFile(vibestd))
    patchServer(bytes)
    await fs.writeFile(vibestd, bytes)
  }

  await fs.chmod(vibestd, 0o755)

  if (process.platform === "darwin") {
    const signed = await w.run(dir, ["codesign", "--force", "-s", "-", vibestd])
    expect(signed.code === 0, `codesign: ${outputOf(signed)}`)
  }
}

const buildCli = async (w: World, dir: string, bin: string, from: string, patchCli?: (bytes: Buffer) => void) => {
  await fs.mkdir(path.dirname(bin), { recursive: true })
  await fs.copyFile(from, bin)
  await fs.chmod(bin, 0o755)

  if (patchCli === undefined) return
  const bytes = Buffer.from(await fs.readFile(bin))
  patchCli(bytes)
  await fs.writeFile(bin, bytes)

  if (process.platform === "darwin") {
    const signed = await w.run(dir, ["codesign", "--force", "-s", "-", bin])
    expect(signed.code === 0, `codesign: ${outputOf(signed)}`)
  }
}

export const buildPackagedVibest = async (
  w: World,
  dir: string,
  options: {
    readonly harnessesDir?: string
    readonly patchServer?: (bytes: Buffer) => void
    readonly patchCli?: (bytes: Buffer) => void
  } = {},
) => {
  const bin = path.join(dir, "bin", "vibest")
  const vibestd = path.join(dir, "libexec", "vibestd")

  await Promise.all([
    buildServer(w, dir, vibestd, options.harnessesDir ?? harnesses, options.patchServer),
    buildCli(w, dir, bin, compiled, options.patchCli),
  ])

  return bin
}
