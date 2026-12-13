import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { REMOTE_LINE } from "@vibest/server/environment/ssh"

describe("remote line", () => {
  it("remote line: runs vibest from ~/.local/bin with the login shell PATH, and keeps the login banner off stdout", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-remote-line-"))

    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text, { mode: 0o755 })
    }

    write(path.join(home, ".local", "bin", "vibest"), '#!/bin/sh\nprintf "%s|%s" "$1" "$PATH"\n')
    const loginShell = path.join(home, "login-shell")

    write(loginShell, '#!/bin/sh\necho "welcome banner"\necho "banner on stderr" >&2\nPATH=/login/bin:$PATH exec env\n')

    const line = (shell: string) =>
      childProcess.spawnSync("sh", ["-c", REMOTE_LINE], {
        env: { HOME: home, SHELL: shell, PATH: "/usr/bin:/bin" },
        encoding: "utf8",
      })

    try {
      const login = line(loginShell)
      assert.strictEqual(login.status, 0, login.stderr)
      assert.strictEqual(login.stdout, `connect|${home}/.local/bin:/login/bin:/usr/bin:/bin:/usr/bin:/bin`)

      const noLogin = line(path.join(home, "missing-shell"))
      assert.strictEqual(noLogin.status, 0, noLogin.stderr)
      assert.strictEqual(noLogin.stdout, `connect|${home}/.local/bin:/usr/bin:/bin`)

      fs.rmSync(path.join(home, ".local"), { recursive: true })
      const missing = line(loginShell)
      assert.strictEqual(missing.status, 127)
      assert.strictEqual(missing.stdout, "")
      assert.include(missing.stderr, "vibest is not installed here")
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })

  it("remote line: takes PATH from the interactive login shell (bun and npm add theirs in the rc), whose rc output stays off stdout; an rc that never ends is given up after 8 s, in the login shell too", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-remote-rc-"))

    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text, { mode: 0o755 })
    }

    write(path.join(home, ".bun", "bin", "vibest"), '#!/bin/sh\nprintf "%s|%s" "$1" "$PATH"\n')

    const rc =
      'case $- in *i*) ;; *) return;; esac\necho "rc banner"\necho "PATH=/printed"\nexport PATH="$HOME/.bun/bin:$PATH"\n'

    write(path.join(home, ".zshrc"), rc)
    write(path.join(home, ".bashrc"), rc)
    write(path.join(home, ".bash_profile"), 'echo "profile banner"\n. "$HOME/.bashrc"\n')

    const line = (shell: string) =>
      childProcess.spawnSync("sh", ["-c", REMOTE_LINE], {
        env: { HOME: home, SHELL: shell, PATH: "/usr/bin:/bin" },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      })

    try {
      for (const shell of ["/bin/zsh", "/bin/bash"].filter((s) => fs.existsSync(s))) {
        const ran = line(shell)
        assert.strictEqual(ran.status, 0, `${shell}: ${ran.stderr}`)
        assert.match(ran.stdout, new RegExp(`^connect\\|${home}/\\.local/bin:${home}/\\.bun/bin:`), shell)
      }

      fs.appendFileSync(path.join(home, ".bashrc"), "exec sleep 60\n")
      const started = Date.now()
      const hung = line("/bin/bash")
      assert.strictEqual(hung.status, 127, hung.stderr)
      assert.include(hung.stderr, "vibest is not installed here")
      assert.isBelow(Date.now() - started, 20_000)
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  }, 40_000)
})
