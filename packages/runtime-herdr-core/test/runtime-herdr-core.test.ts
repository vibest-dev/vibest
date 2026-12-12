import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { NodeFileSystem, NodePath } from "@effect/platform-node-shared"
import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest"
import { Hc, SocketConnector } from "@vibest/herdr-core-sdk"
import * as HcBun from "@vibest/herdr-core-sdk/bun"
import { runtimeContract } from "@vibest/plugin/testing"
import { Effect, Predicate, Ref, Stream } from "effect"

import { commandOf, note } from "../../../tools/reap.ts"
import { KIND, LABEL, make, PRESENT_SESSION, PRESENT_PROJECT_ID, sessionPlace } from "../src/terminal-runtime.ts"

const hcOnPath = childProcess.spawnSync("hc", ["--version"], { stdio: "ignore" }).status === 0

const SOCKET_PATH_LIMIT_SAFE_ROOT = "/tmp/vbhc-"
const root = hcOnPath ? fs.mkdtempSync(SOCKET_PATH_LIMIT_SAFE_ROOT) : ""

const coreEnv = () => {
  const env: Record<string, string> = {}

  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && !key.startsWith("HC_") && !key.startsWith("VIBEST_")) env[key] = value

  return {
    ...env,
    HC_SESSION: "t",
    XDG_RUNTIME_DIR: path.join(root, "r"),
    XDG_STATE_HOME: path.join(root, "s"),
    XDG_CONFIG_HOME: path.join(root, "c"),
    ZDOTDIR: path.join(root, "z"),
  }
}

const socketPath = path.join(root, "r", "herdr-core", "t.sock")

const hcCli = (...args: Array<string>) =>
  childProcess.spawnSync("hc", args, { env: coreEnv(), encoding: "utf8", timeout: 20_000 })

const until = <A, E>(read: Effect.Effect<A, E>, ok: (a: A) => boolean, what: string) =>
  Effect.gen(function* () {
    const deadline = Date.now() + 30_000

    for (;;) {
      const value = yield* read

      if (ok(value)) return value

      if (Date.now() > deadline)
        return yield* Effect.fail(new Error(`${what} within 30 s; last ${JSON.stringify(value)}`))
      yield* Effect.sleep("200 millis")
    }
  })

const withRuntime = <A, E, R>(
  body: (runtime: Effect.Success<ReturnType<typeof make>>, hc: Hc["Service"]) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const connector = yield* SocketConnector
    const connect = (at: string) => Hc.make(at).pipe(Effect.provideService(SocketConnector, connector))
    const hc = yield* connect(socketPath)

    const runtime = yield* make({
      connect,
      socket: socketPath,
      scope: yield* Effect.scope,
      typedLaunch: "2 seconds",
    })

    return yield* body(runtime, hc)
  }).pipe(
    Effect.scoped,
    Effect.provide(HcBun.layer),
    Effect.provide(NodeFileSystem.layer),
    Effect.provide(NodePath.layer),
  )

describe.skipIf(!hcOnPath)("runtime-herdr-core against an isolated herdr-core", () => {
  beforeAll(() => {
    for (const dir of ["r", "s", "c", "z"]) fs.mkdirSync(path.join(root, dir), { recursive: true })
    const started = hcCli("server", "start")

    if (started.status !== 0) throw new Error(`hc server start: ${started.stderr}${started.stdout}`)
    const core = (JSON.parse(started.stdout) as { pid?: number }).pid

    if (core !== undefined) note(core, commandOf(core).trim(), "", root)
  })
  afterAll(() => {
    hcCli("server", "stop")
    fs.rmSync(root, { recursive: true, force: true })
  })

  it.live(
    "passes the shared runtime contract",
    () => withRuntime((runtime) => runtimeContract(runtime, { cwd: fs.realpathSync(root), timeout: "30 seconds" })),
    120_000,
  )

  it.live(
    "readable names survive collisions without changing terminal identity",
    () =>
      withRuntime((runtime) =>
        Effect.gen(function* () {
          const cwd = fs.realpathSync(root)
          const input = { directory: "/work/My Project", cwd, launch: { argv: [], env: {} }, label: "main" }
          const opened = []

          for (const request of [
            input,
            input,
            ...Array.from({ length: 2 }, () => ({
              ...input,
              label: "修复登录",
              launch: {
                harness: "pi",
                argv: [],
                env: { VIBEST_SESSION_ID: "ses_0000000000000000000000a09e" },
              },
            })),
          ])
            opened.push(yield* runtime.open(request))
          const names = ["my-project-main", "my-project-main-2", "pi-a09e", "pi-a09e-2"]
          const listed = hcCli("ls", "--json")
          assert.strictEqual(listed.status, 0, listed.stderr)
          const records = JSON.parse(listed.stdout).terminals as Array<{ address: string; name: string }>

          for (const [i, terminal] of opened.entries()) {
            const address = terminal["address"]!
            assert.isUndefined(terminal["socket"])
            assert.strictEqual(records.find((t) => t.address === address)?.name, names[i])
            const got = hcCli("get", address, "--json")
            assert.strictEqual(got.status, 0, got.stderr)
            assert.strictEqual(JSON.parse(got.stdout).name, names[i])
            yield* runtime.close(terminal)
          }
        }),
      ),
    90_000,
  )

  it.live(
    "a session terminal vibest opens lands in its project's herdr space, in its own tab, and present keeps it there",
    () =>
      withRuntime((runtime, hc) =>
        Effect.gen(function* () {
          const cwd = fs.realpathSync(root)
          const sessionId = "ses_0000000000000000000000b17e"

          const opened = yield* runtime.open({
            projectId: "prj_0000000000000000000000c0de",
            directory: cwd,
            cwd,
            launch: { argv: [], env: { VIBEST_SESSION_ID: sessionId } },
            label: "main",
          })

          const address = opened["address"]!
          const place = sessionPlace("prj_0000000000000000000000c0de", sessionId)
          assert.deepInclude((yield* hc.call("terminal.get", { terminal: address })).labels, place)
          yield* runtime.present!(opened, {
            [PRESENT_SESSION]: sessionId,
            [PRESENT_PROJECT_ID]: "prj_0000000000000000000000c0de",
          })
          assert.deepInclude((yield* hc.call("terminal.get", { terminal: address })).labels, place)
          assert.deepEqual(place, {
            [LABEL.space]: "vibest-prj_0000000000000000000000c0de",
            [LABEL.tab]: "vibest-ses_0000000000000000000000b17e",
          })
          yield* runtime.close(opened)
        }),
      ),
    90_000,
  )

  it.live(
    "a text sent from vibestd reaches a subagent's program byte-identical, with no <hc> tag",
    () =>
      withRuntime((runtime, hc) =>
        Effect.gen(function* () {
          const cwd = fs.realpathSync(root)
          const main = yield* runtime.open({ directory: cwd, cwd, launch: { argv: [], env: {} }, label: "main" })

          const child = yield* runtime.open({
            directory: cwd,
            cwd,
            launch: { argv: ["cat"], env: {} },
            label: "child",
            parent: main,
            near: main,
          })

          yield* until(runtime.process(child), (p) => p.running, "cat did not start")
          const text = `vbt <b>"quoted" $HOME 'single' \\back`
          yield* runtime.send(child, { text })

          const screen = yield* until(
            runtime.read(child, 20),
            (s) => s.split(text).length >= 3,
            "cat did not echo the text",
          )

          assert.notInclude(screen, "<hc")
          const record = yield* hc.call("terminal.get", { terminal: child["address"]! })
          assert.isNotNull(record.parent ?? null)
          assert.isFalse(record.notify ?? false)
          assert.isFalse(record.die_with_parent ?? false)
          yield* runtime.close(child)
          yield* runtime.close(main)
        }),
      ),
    90_000,
  )

  it.live(
    "a kept terminal whose shell dies by a signal gets a shell that still has the env it was opened with",
    () =>
      withRuntime((runtime, hc) =>
        Effect.gen(function* () {
          const cwd = fs.realpathSync(root)
          const marker = `keep${Math.random().toString(16).slice(2, 8)}`

          const terminal = yield* runtime.open({
            directory: cwd,
            cwd,
            launch: { argv: [], env: { VBT_KEEP: marker } },
            label: "keep",
          })

          const pid = (yield* hc.call("terminal.get", { terminal: terminal["address"]! })).pid

          yield* runtime.send(terminal, { text: "kill -9 $$" })
          yield* until(
            hc.call("terminal.get", { terminal: terminal["address"]! }),
            (t) => t.state === "live" && Predicate.isNumber(t.pid) && t.pid !== pid,
            "the core did not replace the killed shell",
          )
          yield* runtime.run!(terminal, { argv: ["sh", "-c", 'printf "kept-%s\\n" "$VBT_KEEP"'], env: {} })
          yield* until(
            runtime.read(terminal, 40),
            (s) => s.includes(`kept-${marker}`),
            "the replacement shell lost VBT_KEEP",
          )
          yield* runtime.close(terminal)
        }),
      ),
    90_000,
  )

  it.live(
    "a program open starts runs as the login shell's child, and its exit leaves that shell in the terminal",
    () =>
      withRuntime((runtime, hc) =>
        Effect.gen(function* () {
          const cwd = fs.realpathSync(root)
          const seen = yield* Ref.make<ReadonlyArray<string>>([])
          yield* runtime.events.pipe(
            Stream.runForEach((e) =>
              Ref.update(seen, (all) => [...all, e.type === "reset" ? "reset" : `${e.type}:${e.terminal["address"]}`]),
            ),
            Effect.forkScoped,
          )
          yield* Effect.sleep("300 millis")

          const terminal = yield* runtime.open({
            directory: cwd,
            cwd,
            launch: { argv: ["sh", "-c", 'echo "ran-$VIBEST_RAN"; sleep 2'], env: { VIBEST_RAN: "vbt" } },
            label: "argv",
          })

          const address = terminal["address"]!
          yield* until(runtime.process(terminal), (p) => p.running, "the program never ran")
          yield* until(Ref.get(seen), (all) => all.includes(`exited:${address}`), "no exited event after it ended")
          assert.isFalse((yield* runtime.process(terminal)).running)
          const record = yield* hc.call("terminal.get", { terminal: address })
          assert.strictEqual(record.state, "live")
          assert.include(yield* runtime.read(terminal, 40), "ran-vbt")
          yield* runtime.close(terminal)
        }),
      ),
    90_000,
  )

  it.live(
    "labels a root session's terminal for herdr-app, leaves the person's own space and tab, and reports the typed program's exit",
    () =>
      withRuntime((runtime, hc) =>
        Effect.gen(function* () {
          const cwd = fs.realpathSync(root)
          const seen = yield* Ref.make<ReadonlyArray<string>>([])
          yield* runtime.events.pipe(
            Stream.runForEach((e) =>
              Ref.update(seen, (all) => [...all, e.type === "reset" ? "reset" : `${e.type}:${e.terminal["address"]}`]),
            ),
            Effect.forkScoped,
          )
          yield* Effect.sleep("300 millis")
          const main = yield* runtime.open({ directory: cwd, cwd, launch: { argv: [], env: {} }, label: "main" })
          const mainAddress = main["address"]!
          yield* hc.call("terminal.label", {
            terminal: mainAddress,
            labels: { [LABEL.space]: "own-space", [LABEL.tab]: "own-tab" },
          })
          yield* runtime.present!(main, { [PRESENT_SESSION]: "session-1", [PRESENT_PROJECT_ID]: "project-1" })

          const labels = (yield* hc.call("terminal.get", { terminal: mainAddress })).labels

          assert.deepInclude(labels, {
            [LABEL.runtime]: KIND,
            [LABEL.project]: "project-1",
            [LABEL.session]: "session-1",
          })
          assert.strictEqual(labels[LABEL.space], "own-space")
          assert.strictEqual(labels[LABEL.tab], "own-tab")
          assert.isTrue((yield* runtime.process(main)).running)
          yield* runtime.run!(main, { argv: ["sleep", "1"], env: {} })
          yield* until(
            Ref.get(seen),
            (all) => all.includes(`exited:${mainAddress}`),
            "no exited event after sleep ended",
          )
          assert.isFalse((yield* runtime.process(main)).running)
          yield* runtime.close(main)
        }),
      ),
    90_000,
  )

  it.live(
    "open with parent pointing to a closed terminal falls back cleanly without parent, and near alone sets no parent",
    () =>
      withRuntime((runtime, hc) =>
        Effect.gen(function* () {
          const cwd = fs.realpathSync(root)
          const first = yield* runtime.open({ directory: cwd, cwd, launch: { argv: [], env: {} }, label: "first" })

          const sibling = yield* runtime.open({
            directory: cwd,
            cwd,
            launch: { argv: [], env: {} },
            label: "sibling",
            near: first,
          })

          const siblingRecord = yield* hc.call("terminal.get", {
            terminal: sibling["address"]!,
          })

          assert.isNull(siblingRecord.parent ?? null)
          yield* runtime.close(first)

          const second = yield* runtime.open({
            directory: cwd,
            cwd,
            launch: { argv: [], env: {} },
            label: "second",
            parent: first,
            near: first,
          })

          assert.notStrictEqual(second["address"], first["address"])
          yield* runtime.close(sibling)
          yield* runtime.close(second)
        }),
      ),
    60_000,
  )
})
