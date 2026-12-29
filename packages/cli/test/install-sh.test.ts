import childProcess from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, it } from "@effect/vitest"

const script = path.join(import.meta.dirname, "..", "install.sh")

const target = `${process.platform}-${process.arch}`

const VIBESTD_STARTS = "#!/bin/sh\necho 'vibestd takes no arguments; start it with vibest server start' >&2\nexit 2\n"

const writeVibestd = (pkg: string, script = VIBESTD_STARTS) => {
  fs.mkdirSync(path.join(pkg, "libexec"), { recursive: true })
  fs.writeFileSync(path.join(pkg, "libexec", "vibestd"), script, { mode: 0o755 })
}

const publishSums = (release: string) =>
  fs.writeFileSync(
    path.join(release, "SHA256SUMS"),
    fs
      .readdirSync(release)
      .filter((f) => f.endsWith(".tar.gz"))
      .map(
        (f) =>
          `${crypto
            .createHash("sha256")
            .update(fs.readFileSync(path.join(release, f)))
            .digest("hex")}  ${f}\n`,
      )
      .join(""),
  )

const installWithOldVersions = (ps: "real" | "failing" | "arguments only") => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-"))
  fs.mkdirSync(path.join(root, "real"))
  fs.symlinkSync(path.join(root, "real"), path.join(root, "linked"))
  const share = path.join(root, "linked", "share", "vibest")
  const releaseArchiveReporting999 = path.join(root, "pkg")
  fs.mkdirSync(path.join(releaseArchiveReporting999, "bin"), { recursive: true })
  fs.writeFileSync(path.join(releaseArchiveReporting999, "bin", "vibest"), "#!/bin/sh\necho 'vibest v9.9.9'\n", {
    mode: 0o755,
  })
  writeVibestd(releaseArchiveReporting999)
  const release = path.join(root, "release")
  fs.mkdirSync(release)
  childProcess.spawnSync("tar", [
    "-czf",
    path.join(release, `vibest-${target}.tar.gz`),
    "-C",
    releaseArchiveReporting999,
    "bin",
    "libexec",
  ])
  publishSums(release)

  const versions = path.join(share, "versions")
  const live = `.download.${process.pid}-a1`

  for (const v of ["0.9.0", "1.0.0", "2.0.0", "3.0.0", live, ".download.999999999-a1", ".download.Ab3xYz"])
    fs.mkdirSync(path.join(versions, v, "bin"), { recursive: true })
  fs.writeFileSync(path.join(share, "current"), "3.0.0\n")
  const fakePs = path.join(root, "fake-ps")
  fs.mkdirSync(fakePs)
  fs.writeFileSync(
    path.join(fakePs, "ps"),
    ps === "failing" ? "#!/bin/sh\nexit 1\n" : '#!/bin/sh\necho "    1 /sbin/init"\necho "  $$ ps $*"\n',
    { mode: 0o755 },
  )

  const pluginDirUser = childProcess.spawn(
    "sh",
    ["-c", "sleep 30; :", path.join(versions, "1.0.0", "harnesses", "claude")],
    { stdio: "ignore" },
  )

  const agentBin = path.join(fs.realpathSync(versions), "0.9.0", "bin")

  const agent = childProcess.spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
    stdio: "ignore",
    env: { ...process.env, VIBEST_CLI_PATH: path.join(agentBin, "vibest"), PATH: `${agentBin}:${process.env.PATH}` },
  })

  try {
    const out = childProcess.spawnSync("sh", [script, "--from", release, "--root", path.join(root, "linked")], {
      env: { ...process.env, PATH: ps === "real" ? process.env.PATH : `${fakePs}:${process.env.PATH}` },
      encoding: "utf8",
    })

    assert.strictEqual(out.status, 0, out.stderr)

    return { left: fs.readdirSync(versions).sort(), live }
  } finally {
    pluginDirUser.kill()
    agent.kill()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

it("install.sh, installing through a symlinked path, keeps the new version, the one before it, any version a running process uses in its arguments or its environment (by its canonical path), and download folders it cannot attribute to a dead process", () => {
  const { left, live } = installWithOldVersions("real")

  assert.deepStrictEqual(left, [".download.Ab3xYz", live, "0.9.0", "1.0.0", "3.0.0", "9.9.9"].sort())
})

for (const ps of ["failing", "arguments only"] as const)
  it(`install.sh removes nothing when ps is ${ps} and so cannot show what the running processes hold`, () => {
    const { left, live } = installWithOldVersions(ps)

    assert.deepStrictEqual(
      left,
      [".download.999999999-a1", ".download.Ab3xYz", live, "0.9.0", "1.0.0", "2.0.0", "3.0.0", "9.9.9"].sort(),
    )
  })

const releasesOn = (root: string, latest: string, listed: ReadonlyArray<string>) => {
  const releases = path.join(root, "releases")
  fs.mkdirSync(path.join(releases, "latest", "download"), { recursive: true })
  fs.writeFileSync(path.join(releases, "latest", "download", "version"), `${latest}\n`)
  fs.writeFileSync(
    `${releases}.atom`,
    listed.map((v) => `<link href="https://github.com/vibest-dev/vibest/releases/tag/v${v}"/>`).join("\n"),
  )

  for (const v of listed) {
    const pkg = path.join(root, "pkg", v)
    fs.mkdirSync(path.join(pkg, "bin"), { recursive: true })
    fs.writeFileSync(path.join(pkg, "bin", "vibest"), `#!/bin/sh\necho 'vibest v${v}'\n`, { mode: 0o755 })
    writeVibestd(pkg)
    const download = path.join(releases, "download", `v${v}`)
    fs.mkdirSync(download, { recursive: true })
    childProcess.spawnSync("tar", ["-czf", path.join(download, `vibest-${target}.tar.gz`), "-C", pkg, "bin", "libexec"])
    publishSums(download)
  }

  return (args: ReadonlyArray<string>, shell = "/bin/sh", extraPath = "") => {
    const at = path.join(root, `install${args.join("")}`)
    const share = path.join(at, "share", "vibest")
    const pathEnv = extraPath === "" ? process.env.PATH : `${extraPath}:${process.env.PATH ?? ""}`

    const out = childProcess.spawnSync("sh", [script, ...args, "--releases", `file://${releases}`, "--root", at], {
      env: { ...process.env, HOME: root, SHELL: shell, PATH: pathEnv },
      encoding: "utf8",
    })

    const read = (name: string) =>
      fs.existsSync(path.join(share, name)) ? fs.readFileSync(path.join(share, name), "utf8").trim() : undefined

    return {
      status: out.status,
      stdout: out.stdout,
      stderr: out.stderr,
      current: read("current"),
      releases: read("releases"),
    }
  }
}

it("install.sh installs the newest stable release, and with --beta the newest release of either channel", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-"))

  try {
    const install = releasesOn(root, "0.2.0", ["0.3.0-beta.1", "0.2.0", "0.2.0-beta.9", "0.1.0", "0.3.0-beta.10"])
    assert.deepInclude(install([]), { status: 0, current: "0.2.0", releases: `file://${path.join(root, "releases")}` })
    assert.deepInclude(install(["--beta"]), { status: 0, current: "0.3.0-beta.10" })
    const stableNewest = releasesOn(path.join(root, "b"), "1.0.0", ["1.0.0", "1.0.0-beta.3"])
    assert.deepInclude(stableNewest(["--beta"]), { status: 0, current: "1.0.0" })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it("install.sh ends a first install with how to start, after the PATH line, and says nothing of it when it replaces a version", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-"))

  try {
    const install = releasesOn(root, "0.2.0", ["0.2.0"])
    const pathLine = `Add ${path.join(root, "install", "bin")} to your PATH to run vibest.\n`
    assert.isTrue(install([]).stdout.endsWith(`${pathLine}Then run vibest in the folder you want to work in.\n`))
    assert.isTrue(install([]).stdout.endsWith(pathLine))

    const onPathRoot = path.join(root, "on-path")
    const onPath = releasesOn(onPathRoot, "0.2.0", ["0.2.0"])
    const bin = path.join(onPathRoot, "install", "bin")
    assert.isTrue(
      onPath([], "/bin/zsh", bin).stdout.endsWith(
        `vibest 0.2.0 installed: ${path.join(bin, "vibest")}\nRun vibest in the folder you want to work in.\n`,
      ),
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it("install.sh prints the line that puts its bin folder on PATH in the person's shell", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-"))
  const bashFile = process.platform === "darwin" ? "~/.bash_profile" : "~/.bashrc"

  try {
    const install = releasesOn(root, "0.2.0", ["0.2.0"])
    install([])

    for (const [shell, line] of [
      ["/bin/zsh", `echo 'export PATH="$HOME/install/bin:$PATH"' >> ~/.zshrc`],
      ["/usr/bin/bash", `echo 'export PATH="$HOME/install/bin:$PATH"' >> ${bashFile}`],
      ["/opt/homebrew/bin/fish", `fish_add_path "$HOME/install/bin"`],
    ] as const)
      assert.isTrue(
        install([], shell).stdout.endsWith(`Paste this line and open a new terminal:\n\n  ${line}\n\n`),
        shell,
      )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it("install.sh refuses to install a beta when there is no stable release, naming --beta", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-"))

  try {
    const r = releasesOn(root, "0.0.1-beta.19", ["0.0.1-beta.19"])([])
    assert.strictEqual(r.status, 1)
    assert.isUndefined(r.current)
    assert.include(r.stderr, "no stable release yet")
    assert.include(r.stderr, "run this install.sh again with sh -s -- --beta instead of sh")
    assert.notInclude(r.stderr, "/latest/download/install.sh")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

const installOver = (
  prepare: (share: string) => void,
  publish: (release: string) => void = publishSums,
  vibestd = VIBESTD_STARTS,
) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-"))
  const share = path.join(root, "share", "vibest")
  const bin = path.join(root, "bin")
  const pkg = path.join(root, "pkg")
  const release = path.join(root, "release")
  fs.mkdirSync(path.join(pkg, "bin"), { recursive: true })
  fs.writeFileSync(path.join(pkg, "bin", "vibest"), "#!/bin/sh\necho 'vibest v9.9.9'\n", { mode: 0o755 })
  writeVibestd(pkg, vibestd)
  fs.mkdirSync(release)
  childProcess.spawnSync("tar", ["-czf", path.join(release, `vibest-${target}.tar.gz`), "-C", pkg, "bin", "libexec"])
  publish(release)
  const old = path.join(share, "versions", "1.0.0", "bin", "vibest")
  fs.mkdirSync(path.dirname(old), { recursive: true })
  fs.writeFileSync(old, "#!/bin/sh\necho 'vibest v1.0.0'\n", { mode: 0o755 })
  fs.mkdirSync(bin)
  fs.symlinkSync(old, path.join(bin, "vibest"))
  fs.writeFileSync(path.join(share, "current"), "1.0.0\n")
  prepare(share)

  try {
    const out = childProcess.spawnSync("sh", [script, "--from", release, "--root", root], { encoding: "utf8" })

    const runs = childProcess.spawnSync(path.join(bin, "vibest"), ["--version"], { encoding: "utf8" }).stdout.trim()

    return {
      status: out.status,
      stderr: out.stderr,
      runs,
      current: fs.readFileSync(path.join(share, "current"), "utf8"),
    }
  } finally {
    fs.chmodSync(path.join(share, "current"), 0o644)
    fs.chmodSync(bin, 0o755)
    fs.rmSync(root, { recursive: true, force: true })
  }
}

it("install.sh refuses an existing version directory that differs from the download and leaves the old install running", () => {
  const r = installOver((share) => fs.mkdirSync(path.join(share, "versions", "9.9.9", "bin"), { recursive: true }))

  assert.strictEqual(r.status, 1)
  assert.include(r.stderr, "differs from the 9.9.9 download")
  assert.deepInclude(r, { runs: "vibest v1.0.0", current: "1.0.0\n" })
})

it("install.sh installs nothing from a release whose SHA256SUMS is missing, has no line for the archive, or lists another SHA-256", () => {
  const archive = `vibest-${target}.tar.gz`

  const cases = [
    [() => {}, "SHA256SUMS could not be read"],
    [
      (release: string) => fs.writeFileSync(path.join(release, "SHA256SUMS"), `${"1".repeat(64)}  other.tar.gz\n`),
      `lists no SHA-256 for ${archive}`,
    ],
    [
      (release: string) => fs.writeFileSync(path.join(release, "SHA256SUMS"), `${"0".repeat(64)}  ${archive}\n`),
      `checksum mismatch for ${archive}`,
    ],
  ] as const

  for (const [publish, said] of cases) {
    const r = installOver(() => {}, publish)

    assert.strictEqual(r.status, 1, r.stderr)
    assert.include(r.stderr, said)
    assert.include(r.stderr, "nothing was installed")
    assert.deepInclude(r, { runs: "vibest v1.0.0", current: "1.0.0\n" })
  }
})

it("install.sh installs nothing when the new vibestd cannot start, naming the loader's first error line", () => {
  const r = installOver(
    () => {},
    publishSums,
    "#!/bin/sh\necho 'Error loading shared library libstdc++.so.6: No such file or directory (needed by vibestd)' >&2\necho 'Error relocating vibestd: _ZdlPv: symbol not found' >&2\nexit 127\n",
  )

  assert.strictEqual(r.status, 1)
  assert.strictEqual(
    r.stderr,
    "vibest: vibestd cannot start on this system (Error loading shared library libstdc++.so.6: No such file or directory (needed by vibestd)). Nothing was installed\n",
  )
  assert.deepInclude(r, { runs: "vibest v1.0.0", current: "1.0.0\n" })
})

it("install.sh that cannot write its link leaves the old install running and recorded", () => {
  const r = installOver((share) => fs.chmodSync(path.join(share, "..", "..", "bin"), 0o555))

  assert.notStrictEqual(r.status, 0)
  assert.deepInclude(r, { runs: "vibest v1.0.0", current: "1.0.0\n" })
})

it("install.sh that cannot record the new version leaves the old install running and recorded", () => {
  const r = installOver((share) => fs.chmodSync(path.join(share, "current"), 0o444))

  assert.notStrictEqual(r.status, 0)
  assert.deepInclude(r, { runs: "vibest v1.0.0", current: "1.0.0\n" })
})

it("install.sh installs over an existing identical version directory a harness wrote into", () => {
  const r = installOver((share) => {
    const dir = path.join(share, "versions", "9.9.9")
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true })
    fs.writeFileSync(path.join(dir, "bin", "vibest"), "#!/bin/sh\necho 'vibest v9.9.9'\n", { mode: 0o755 })
    writeVibestd(dir)
    fs.writeFileSync(path.join(dir, "tsconfig.json"), "{}")
  })

  assert.strictEqual(r.status, 0, r.stderr)
  assert.deepInclude(r, { runs: "vibest v9.9.9", current: "9.9.9\n" })
})

it("install.sh unpacks both bin/vibest and libexec/vibestd and runs through the installed symlink", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-libexec-"))
  const share = path.join(root, "share", "vibest")
  const bin = path.join(root, "bin")
  const pkg = path.join(root, "pkg")
  const release = path.join(root, "release")
  fs.mkdirSync(path.join(pkg, "bin"), { recursive: true })
  fs.mkdirSync(path.join(pkg, "libexec"), { recursive: true })
  fs.writeFileSync(
    path.join(pkg, "libexec", "vibestd"),
    '#!/bin/sh\necho LIBEXEC:$*\n[ "$*" != --version ] || exit 2\n',
    { mode: 0o755 },
  )
  fs.writeFileSync(
    path.join(pkg, "bin", "vibest"),
    '#!/bin/sh\nif [ "${1:-}" = "--version" ]; then echo "vibest v9.9.9"; exit 0; fi\np="$0"\nwhile [ -L "$p" ]; do d=$(cd "$(dirname "$p")" && pwd); l=$(readlink "$p"); case "$l" in /*) p="$l" ;; *) p="$d/$l" ;; esac; done\nd=$(cd "$(dirname "$p")/.." && pwd)\nexec "$d/libexec/vibestd" "$@"\n',
    { mode: 0o755 },
  )
  fs.mkdirSync(release)
  childProcess.spawnSync("tar", ["-czf", path.join(release, `vibest-${target}.tar.gz`), "-C", pkg, "bin", "libexec"])
  publishSums(release)

  try {
    const out = childProcess.spawnSync("sh", [script, "--from", release, "--root", root], { encoding: "utf8" })

    assert.strictEqual(out.status, 0, out.stderr)
    assert.isTrue(fs.existsSync(path.join(share, "versions", "9.9.9", "libexec", "vibestd")))

    const ran = childProcess.spawnSync(path.join(bin, "vibest"), ["status"], { encoding: "utf8" })
    assert.strictEqual(ran.status, 0, ran.stderr)
    assert.strictEqual(ran.stdout.trim(), "LIBEXEC:status")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it("install.sh --from installs from a folder whose path contains spaces", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-install-space-"))
  const pkg = path.join(root, "pkg")
  const release = path.join(root, "Vibest 2.app", "Contents", "Resources", "vibest")
  fs.mkdirSync(path.join(pkg, "bin"), { recursive: true })
  fs.writeFileSync(path.join(pkg, "bin", "vibest"), "#!/bin/sh\necho 'vibest v9.9.9'\n", { mode: 0o755 })
  writeVibestd(pkg)
  fs.mkdirSync(release, { recursive: true })
  childProcess.spawnSync("tar", ["-czf", path.join(release, `vibest-${target}.tar.gz`), "-C", pkg, "bin", "libexec"])
  publishSums(release)

  try {
    const out = childProcess.spawnSync("sh", [script, "--from", release, "--root", root], { encoding: "utf8" })

    assert.strictEqual(out.status, 0, out.stderr)
    assert.strictEqual(
      childProcess.execFileSync(path.join(root, "bin", "vibest"), ["--version"], { encoding: "utf8" }).trim(),
      "vibest v9.9.9",
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
