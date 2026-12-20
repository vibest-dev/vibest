import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { launchLine } from "@vibest/core/agent/launch"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { typedLine } from "@vibest/plugin/builtin/launch"
import { ConfigProvider, Effect, FileSystem, Path } from "effect"

const argvOf = (command: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const child = Bun.spawn([...command], {
      stdout: "pipe",
      stderr: "pipe",
    })

    const [stdout, stderr, code] = yield* Effect.all(
      [
        Effect.promise(() => new Response(child.stdout).text()),
        Effect.promise(() => new Response(child.stderr).text()),
        Effect.promise(() => child.exited),
      ],
      { concurrency: 3 },
    )

    assert.strictEqual(code, 0, stderr)

    return JSON.parse(stdout) as unknown
  })

const argvScript = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* tempDirectory("vibest-launch-line-")
  const script = path.join(dir, "argv.py")
  yield* fs.writeFileString(script, "#!/usr/bin/env python3\nimport json, sys\nprint(json.dumps(sys.argv))\n")
  yield* fs.chmod(script, 0o755)

  return { dir, script }
})

const inFixture =
  (dir: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ TMPDIR: dir }))))

describe("launchLine", () => {
  it.effect("run through sh yields exactly launch.argv, including newlines, quotes and $", () =>
    Effect.gen(function* () {
      const { dir, script } = yield* argvScript
      const message = "line1\nline2 with 'quotes' and $HOME and \"double\""
      const id = "abcd1234-abcd-4abc-8abc-abcd1234abcd"

      const launch = {
        harness: "test",
        argv: [script, "--", message],
        prompt: message,
        env: { VIBEST_SESSION_ID: id, VIBEST_PROCESS_ID: "4", VIBEST_HOME: dir },
      }

      const line = yield* launchLine(launch).pipe(inFixture(dir))
      assert.strictEqual(line[0], "env")
      assert.ok(line.includes("VIBEST_PROCESS_ID=4"))
      assert.deepStrictEqual(yield* argvOf(line), launch.argv)
    }).pipe(Effect.provide(services)),
  )

  it.effect("the harness gets no terminal resume token, so only vibest restarts it after its terminal comes back", () =>
    Effect.gen(function* () {
      const { dir } = yield* argvScript

      const launch = {
        harness: "test",
        argv: ["sh", "-c", 'printf "%s" "${OSC7577_TOKEN-unset}"'],
        env: { VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd", VIBEST_HOME: dir },
      }

      const child = Bun.spawn([...(yield* launchLine(launch).pipe(inFixture(dir)))], {
        stdout: "pipe",
        env: { ...Bun.env, OSC7577_TOKEN: "t" },
      })

      assert.strictEqual(yield* Effect.promise(() => new Response(child.stdout).text()), "unset")
    }).pipe(Effect.provide(services)),
  )

  it.effect(
    "launch.sh sets the harness's launchEnv but never writes a caller env value or PATH to disk (I-473, S1)",
    () =>
      Effect.gen(function* () {
        const { dir, script } = yield* argvScript
        const fs = yield* FileSystem.FileSystem
        const launchEnv = { OPENCODE_CONFIG_CONTENT: '{"plugin":["vibest"]}' }

        const launch = {
          harness: "opencode",
          argv: [script, "do the task"],
          prompt: "do the task",
          env: {
            ...launchEnv,
            API_KEY: "s3cret",
            PATH: "/vibestd/bin",
            VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abce",
            VIBEST_HOME: dir,
          },
          launchEnv,
        }

        const line = yield* typedLine(launch).pipe(inFixture(dir))
        const file = line.replace(/^sh /, "").replace(/^'|'$/g, "")
        assert.isTrue(file.startsWith(`${dir}/`))
        const saved = yield* fs.readFileString(file)
        assert.include(saved, "OPENCODE_CONFIG_CONTENT=")
        assert.notInclude(saved, "s3cret")
        assert.notInclude(saved, "PATH=")
      }).pipe(Effect.provide(services)),
  )

  it.effect(
    "a long launch is typed as a short line, since a tty drops input past 1024 bytes before the shell reads it",
    () =>
      Effect.gen(function* () {
        const { dir, script } = yield* argvScript
        const message = "do the task"

        const launch = {
          harness: "test",
          argv: [script, "--allowedTools", `Bash,${"Read(//long/path/**),".repeat(80)}`, message],
          prompt: message,
          env: { VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd", VIBEST_HOME: dir },
        }

        const line = yield* typedLine(launch).pipe(inFixture(dir))
        assert.isBelow(new TextEncoder().encode(line).length, 1024)
        assert.deepStrictEqual(yield* argvOf(["sh", "-c", line]), launch.argv)
      }).pipe(Effect.provide(services)),
  )
})
