import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, it } from "@effect/vitest"

import { detectPlatformTarget } from "../src/platform-target.ts"

const launcherSource = path.join(import.meta.dirname, "..", "bin", "vibest")
const target = detectPlatformTarget()

const setupMockInstall = (cliPkgJson: string, targetPkgJson?: string) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-launcher-"))
  const cliDir = path.join(root, "node_modules", "@vibest", "cli")
  const cliBin = path.join(cliDir, "bin", "vibest")
  fs.mkdirSync(path.dirname(cliBin), { recursive: true })
  fs.copyFileSync(launcherSource, cliBin)
  fs.chmodSync(cliBin, 0o755)
  fs.writeFileSync(path.join(cliDir, "package.json"), cliPkgJson)

  if (targetPkgJson !== undefined) {
    const platDir = path.join(root, "node_modules", "@vibest", `cli-${target}`)
    const platBin = path.join(platDir, "bin", "vibest")
    fs.mkdirSync(path.dirname(platBin), { recursive: true })
    fs.writeFileSync(platBin, "#!/bin/sh\necho RAN_NATIVE_BINARY\n", { mode: 0o755 })
    fs.writeFileSync(path.join(platDir, "package.json"), targetPkgJson)
  }

  return { root, cliBin }
}

it("bin/vibest fails closed on compact single-line package.json version mismatch", () => {
  const { root, cliBin } = setupMockInstall(
    '{"name":"@vibest/cli","version":"0.0.9"}',
    `{"name":"@vibest/cli-${target}","version":"0.0.8"}`,
  )

  try {
    const res = childProcess.spawnSync(cliBin, ["--version"], { encoding: "utf8" })
    assert.notStrictEqual(res.status, 0)
    assert.include(res.stderr, `@vibest/cli-${target}@0.0.8 does not match @vibest/cli@0.0.9`)
    assert.notInclude(res.stdout, "RAN_NATIVE_BINARY")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it("bin/vibest omits trailing @ in install hint when cli version is missing", () => {
  const { root, cliBin } = setupMockInstall('{"name":"@vibest/cli"}')

  try {
    const res = childProcess.spawnSync(cliBin, ["--version"], { encoding: "utf8" })
    assert.notStrictEqual(res.status, 0)
    assert.include(res.stderr, `@vibest/cli-${target}`)
    assert.notInclude(res.stderr, `@vibest/cli-${target}@`)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it("bin/vibest self-heals via symlink so the platform binary resolves sibling libexec/vibestd on every run", () => {
  const { root, cliBin } = setupMockInstall(
    '{"name":"@vibest/cli","version":"0.0.9"}',
    `{"name":"@vibest/cli-${target}","version":"0.0.9"}`,
  )

  try {
    const platDir = path.join(root, "node_modules", "@vibest", `cli-${target}`)
    const platBin = path.join(platDir, "bin", "vibest")
    const platLibexec = path.join(platDir, "libexec", "vibestd")
    fs.mkdirSync(path.dirname(platLibexec), { recursive: true })
    fs.writeFileSync(platLibexec, "#!/bin/sh\necho LIBEXEC_OK:$*\n", { mode: 0o755 })
    fs.writeFileSync(
      platBin,
      '#!/bin/sh\np="$0"\nwhile [ -L "$p" ]; do d=$(cd "$(dirname "$p")" && pwd); l=$(readlink "$p"); case "$l" in /*) p="$l" ;; *) p="$d/$l" ;; esac; done\nd=$(cd "$(dirname "$p")/.." && pwd)\nexec "$d/libexec/vibestd" "$@"\n',
      { mode: 0o755 },
    )

    const first = childProcess.spawnSync(cliBin, ["status"], { encoding: "utf8" })
    assert.strictEqual(first.status, 0, first.stderr)
    assert.strictEqual(first.stdout.trim(), "LIBEXEC_OK:status")
    assert.isTrue(fs.lstatSync(cliBin).isSymbolicLink())

    const second = childProcess.spawnSync(cliBin, ["list"], { encoding: "utf8" })
    assert.strictEqual(second.status, 0, second.stderr)
    assert.strictEqual(second.stdout.trim(), "LIBEXEC_OK:list")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it("bin/vibest resolves strict pnpm directory-symlink layouts using physical paths and leaves the pnpm store as pnpm wrote it, since pnpm's bin shim runs it with sh", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-launcher-pnpm-"))

  try {
    const storeNodeModules = path.join(root, "node_modules", ".pnpm", "@vibest+cli@0.0.9", "node_modules")
    const storeCliDir = path.join(storeNodeModules, "@vibest", "cli")
    const storeCliBin = path.join(storeCliDir, "bin", "vibest")
    const storePlatDir = path.join(storeNodeModules, "@vibest", `cli-${target}`)
    const storePlatBin = path.join(storePlatDir, "bin", "vibest")
    const storePlatLibexec = path.join(storePlatDir, "libexec", "vibestd")

    fs.mkdirSync(path.dirname(storeCliBin), { recursive: true })
    fs.mkdirSync(path.dirname(storePlatBin), { recursive: true })
    fs.mkdirSync(path.dirname(storePlatLibexec), { recursive: true })
    fs.copyFileSync(launcherSource, storeCliBin)
    fs.chmodSync(storeCliBin, 0o755)
    fs.writeFileSync(path.join(storeCliDir, "package.json"), '{"name":"@vibest/cli","version":"0.0.9"}')
    fs.writeFileSync(path.join(storePlatDir, "package.json"), `{"name":"@vibest/cli-${target}","version":"0.0.9"}`)
    fs.writeFileSync(storePlatLibexec, "#!/bin/sh\necho PNPM_LIBEXEC_OK:$*\n", { mode: 0o755 })
    fs.writeFileSync(
      storePlatBin,
      '#!/bin/sh\np="$0"\nwhile [ -L "$p" ]; do d=$(cd "$(dirname "$p")" && pwd -P); l=$(readlink "$p"); case "$l" in /*) p="$l" ;; *) p="$d/$l" ;; esac; done\nd=$(cd "$(dirname "$p")/.." && pwd -P)\nexec "$d/libexec/vibestd" "$@"\n',
      { mode: 0o755 },
    )

    const topScopeDir = path.join(root, "node_modules", "@vibest")
    const topBinDir = path.join(root, "node_modules", ".bin")
    fs.mkdirSync(topScopeDir, { recursive: true })
    fs.mkdirSync(topBinDir, { recursive: true })
    fs.symlinkSync("../.pnpm/@vibest+cli@0.0.9/node_modules/@vibest/cli", path.join(topScopeDir, "cli"))
    const invoked = path.join(topBinDir, "vibest")
    fs.symlinkSync("../@vibest/cli/bin/vibest", invoked)

    const first = childProcess.spawnSync(invoked, ["status"], { encoding: "utf8" })
    assert.strictEqual(first.status, 0, first.stderr)
    assert.strictEqual(first.stdout.trim(), "PNPM_LIBEXEC_OK:status")
    assert.isFalse(fs.lstatSync(storeCliBin).isSymbolicLink())

    const second = childProcess.spawnSync("/bin/sh", [invoked, "list"], { encoding: "utf8" })
    assert.strictEqual(second.status, 0, second.stderr)
    assert.strictEqual(second.stdout.trim(), "PNPM_LIBEXEC_OK:list")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
