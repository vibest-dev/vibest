import childProcess from "node:child_process"
import util from "node:util"

import { assert, describe, it } from "@effect/vitest"
import { PATH_WITHOUT_HARNESS_CLIS, pingOf, recordedInfo, runVibestd as startVibestd } from "@vibest/cli/fakes/fakes"
import { cliHeaders, connect, probe } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { tempDaemonLayout, tempDirectory } from "@vibest/core/fakes/directory"
import { ID } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import { LOG_MAX_BYTES } from "@vibest/server/logging"
import { Effect, Fiber, FileSystem } from "effect"

import { server as host } from "../src/vibestd/host.bun.ts"
import { services } from "../src/vibestd/platform.bun.ts"
import { liveness } from "../src/vibestd/processes.bun.ts"

const runVibestd = startVibestd(require.resolve("@vibest/cli/main"))
const execFile = util.promisify(childProcess.execFile)

const server = (home: string) =>
  runVibestd(home, { HOME: home, VIBEST_HOME: home, TMPDIR: home, PATH: PATH_WITHOUT_HARNESS_CLIS })

describe.concurrent("vibestd.json lock", () => {
  it.live("a lock file this user may only read: vibestd fails as unavailable, never as a second holder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* tempDaemonLayout()
      yield* fs.writeFileString(layout.serverInfo, "")
      yield* fs.chmod(layout.serverInfo, 0o400)
      const run = yield* server(layout.home)
      assert.strictEqual(run.code, 1)
      assert.include(run.stderr, "ServerLockUnavailable")
      assert.include(run.stderr, "EACCES")
      assert.isFalse(yield* fs.exists(layout.database))
      assert.isFalse(yield* probe(layout.socket))
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live(
    "the lock held by a process that never answers: vibestd waits, then fails without unlinking the socket",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* tempDaemonLayout()
        assert.isDefined(yield* host.lock(layout.serverInfo))
        yield* fs.writeFileString(layout.socket, "")
        const run = yield* server(layout.home)
        assert.strictEqual(run.code, 1)
        assert.include(run.stderr, "ServerNotAnswering")
        assert.isTrue(yield* fs.exists(layout.socket))
        assert.isFalse(yield* fs.exists(layout.database))
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "concurrent starts: exactly one vibestd serves, the others wait for it and exit 0",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* tempDaemonLayout()
        const line = `${"x".repeat(127)}\n`
        const count = Math.ceil((LOG_MAX_BYTES + 1) / line.length)
        yield* fs.writeFileString(layout.log, `HEAD-CONCURRENT-TRIM\n${line.repeat(count)}TAIL-CONCURRENT-TRIM\n`)
        const starts = yield* Effect.forEach([1, 2, 3, 4], () => Effect.forkScoped(server(layout.home)))
        const ping = yield* pingOf(layout.socket)
        assert.deepStrictEqual(ping.runtimes, [])
        const running = [...starts]
        const exited: Array<{ readonly code: number; readonly stdout: string; readonly stderr: string }> = []

        for (const deadline = Date.now() + 30_000; running.length > 1 && Date.now() < deadline;) {
          for (let i = running.length - 1; i >= 0; i--) {
            if (running[i]!.pollUnsafe() === undefined) continue
            exited.push(yield* Fiber.join(running.splice(i, 1)[0]!))
          }

          if (running.length > 1) yield* Effect.sleep("20 millis")
        }

        assert.strictEqual(exited.length, 3)
        assert.strictEqual(running.length, 1)
        assert.isUndefined(running[0]!.pollUnsafe())

        for (const run of exited) assert.strictEqual(run.code, 0)
        assert.strictEqual(liveness(ping.pid!), "alive")
        yield* recordedInfo(layout.serverInfo, ping.instance)
        const text = yield* fs.readFileString(layout.log)
        assert.include(text, "already running")
        assert.include(text, "TAIL-CONCURRENT-TRIM")
        assert.notInclude(text, "HEAD-CONCURRENT-TRIM")
        const identity = JSON.parse(yield* fs.readFileString(layout.identity)) as { id: string }
        assert.match(identity.id, ID, "the starts made one identity")
        assert.deepStrictEqual(
          (yield* fs.readDirectory(layout.home)).filter((f) => f.startsWith("identity.json.")),
          [],
          "no temp file is left",
        )
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "an vibestd killed with SIGKILL, its PID in vibestd.json now another live process: the next vibestd starts and signals nobody",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* tempDaemonLayout()
        const first = yield* Effect.forkScoped(server(layout.home))
        const old = yield* pingOf(layout.socket)
        const info = yield* recordedInfo(layout.serverInfo, old.instance)
        process.kill(old.pid!, "SIGKILL")
        yield* Fiber.await(first)
        assert.strictEqual(liveness(old.pid!), "exited")
        assert.isTrue(yield* fs.exists(layout.socket))
        yield* fs.writeFileString(layout.serverInfo, JSON.stringify({ ...info, pid: process.pid }))
        yield* Effect.forkScoped(server(layout.home))
        const next = yield* pingOf(layout.socket)
        assert.notStrictEqual(next.instance, old.instance)
        assert.notStrictEqual(next.pid, process.pid)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "the lock is held for the scope and readable meanwhile: another process (spawned async, so this file's servers keep answering) stays BUSY until the scope closes, then the file is empty",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* Layout.make(yield* tempDirectory("vibest-home-"))

        const contend = (file: string) =>
          Effect.promise(() =>
            execFile(process.execPath, [`${import.meta.dirname}/lock-contender.ts`, file], {
              encoding: "utf8",
              timeout: 30_000,
            }),
          ).pipe(Effect.map(({ stdout }) => stdout.trim()))

        yield* Effect.gen(function* () {
          const write = yield* host.lock(layout.serverInfo)
          yield* write!('{"pid":1}')
          assert.strictEqual(yield* fs.readFileString(layout.serverInfo), '{"pid":1}')

          for (let i = 0; i < 3; i++) {
            Bun.gc(true)
            assert.strictEqual(yield* contend(layout.serverInfo), "BUSY")
            yield* Effect.sleep("300 millis")
          }
        }).pipe(Effect.scoped)
        assert.strictEqual(yield* fs.readFileString(layout.serverInfo), "")
        assert.strictEqual(yield* contend(layout.serverInfo), "ACQUIRED")
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "tightens pre-existing 0644 vibestd.json to 0600, publishes ws inside ServerInfo, and truncates on stop",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* tempDaemonLayout()
        yield* fs.writeFileString(layout.serverInfo, "")
        yield* fs.chmod(layout.serverInfo, 0o644)

        const proc = yield* Effect.forkScoped(server(layout.home))
        const ping = yield* pingOf(layout.socket)
        const info = yield* recordedInfo(layout.serverInfo, ping.instance)

        assert.strictEqual((yield* fs.stat(layout.serverInfo)).mode & 0o777, 0o600)
        assert.isDefined(info.http)
        assert.strictEqual(info.http?.url, `http://127.0.0.1:${info.http?.port}`)
        assert.isAbove(info.http?.port ?? 0, 0)
        assert.match(info.http?.token ?? "", /^[a-f0-9]{64}$/)
        assert.strictEqual(info.http?.protocol, PROTOCOL)

        process.kill(ping.pid!, "SIGTERM")
        yield* Fiber.await(proc)
        assert.strictEqual(yield* fs.readFileString(layout.serverInfo), "")
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "started with a bare PATH, as over ssh: a harness on that PATH runs with the interpreter only the login shell's PATH has",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* tempDaemonLayout()
        const bare = `${layout.home}/bare`
        const login = `${layout.home}/login`
        const shell = `${layout.home}/login-shell`

        const program = (file: string, text: string) =>
          Effect.andThen(fs.writeFileString(file, text), fs.chmod(file, 0o755))

        yield* fs.makeDirectory(bare)
        yield* fs.makeDirectory(login)
        yield* program(`${bare}/pi`, "#!/usr/bin/env vibest-test-node\n")
        yield* program(`${login}/vibest-test-node`, "#!/bin/sh\necho 1.2.3\n")
        yield* program(shell, `#!/bin/sh\necho "welcome banner"\nPATH='${login}':$PATH exec env\n`)

        const proc = yield* Effect.forkScoped(
          runVibestd(layout.home, {
            HOME: layout.home,
            VIBEST_HOME: layout.home,
            TMPDIR: layout.home,
            SHELL: shell,
            PATH: `${bare}:/usr/bin:/bin`,
          }),
        )

        const ping = yield* pingOf(layout.socket)
        const raw = yield* connect(layout.socket)

        const pi = yield* withHeaders(raw["server.harness"]["harness.get"]({ params: { harness: "pi" } }), cliHeaders())

        assert.strictEqual(pi.version, "1.2.3")
        process.kill(ping.pid!, "SIGTERM")
        yield* Fiber.await(proc)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "records http in ServerInfo even when vibest.json still has the removed tcpListener key",
    () =>
      Effect.gen(function* () {
        const layout = yield* tempDaemonLayout({ tcpListener: false })
        const proc = yield* Effect.forkScoped(server(layout.home))
        const ping = yield* pingOf(layout.socket)
        const info = yield* recordedInfo(layout.serverInfo, ping.instance)
        assert.match(info.http?.url ?? "", /^http:\/\/127\.0\.0\.1:\d+$/)
        process.kill(ping.pid!, "SIGTERM")
        yield* Fiber.await(proc)
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )
})
