import { Deferred, Effect, Layer, type PlatformError, Predicate, Sink, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export interface Call {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly line: string
  readonly cwd: string | undefined
  readonly env: ChildProcess.CommandOptions["env"]
  readonly stdin: ChildProcess.CommandOptions["stdin"]
  readonly stdout: ChildProcess.CommandOptions["stdout"]
  readonly detached: boolean
}

export interface Process {
  readonly stdout?: string | Stream.Stream<Uint8Array> | undefined
  readonly stderr?: string | Stream.Stream<Uint8Array> | undefined
  readonly all?: string | Stream.Stream<Uint8Array> | undefined
  readonly exitCode?: number | Effect.Effect<number> | undefined
  readonly pid?: number | undefined
  readonly serve?: ((stdin: Stream.Stream<Uint8Array>, pid: number) => Stream.Stream<Uint8Array>) | undefined
}

export interface FakeSpawner {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly layer: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>
  readonly calls: ReadonlyArray<Call>
  readonly alive: (pid: number) => boolean
}

const encoder = new TextEncoder()

const bytes = (output: string | Stream.Stream<Uint8Array> | undefined): Stream.Stream<Uint8Array> =>
  output === undefined ? Stream.empty : Predicate.isString(output) ? Stream.make(encoder.encode(output)) : output

const stdinOf = (stdin: Call["stdin"]): Stream.Stream<Uint8Array> => {
  if (stdin === undefined || Predicate.isString(stdin)) return Stream.empty

  if (Stream.isStream(stdin)) return Stream.orDie(stdin)

  return Predicate.isString(stdin.stream) ? Stream.empty : Stream.orDie(stdin.stream)
}

export const make = (
  script: (call: Call) => Process | Effect.Effect<Process, PlatformError.PlatformError>,
): FakeSpawner => {
  const calls: Array<Call> = []
  const running = new Set<number>()
  let nextPid = 1000

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die("the fake spawner runs no pipelines")

      const call: Call = {
        command: command.command,
        args: command.args.map(String),
        line: [command.command, ...command.args].join(" "),
        cwd: command.options.cwd,
        env: command.options.env,
        stdin: command.options.stdin,
        stdout: command.options.stdout,
        detached: command.options.detached === true,
      }

      calls.push(call)

      const answer = yield* Effect.suspend(() => {
        const reply = script(call)

        return Effect.isEffect(reply) ? reply : Effect.succeed(reply)
      })

      const pid = answer.pid ?? nextPid++
      const exited = yield* Deferred.make<number>()
      const killed = yield* Deferred.make<void>()
      const drained = yield* Deferred.make<void>()
      const done = Deferred.succeed(drained, undefined)
      running.add(pid)

      const exit = (code: number) =>
        Deferred.succeed(exited, code).pipe(Effect.andThen(Effect.sync(() => running.delete(pid))), Effect.asVoid)

      const kill = Deferred.succeed(killed, undefined).pipe(Effect.andThen(exit(143)))
      yield* Effect.addFinalizer(() => kill)

      const output = answer.serve ? answer.serve(stdinOf(call.stdin), pid) : bytes(answer.stdout)

      const exitCode =
        answer.exitCode === undefined
          ? Effect.succeed(0)
          : Predicate.isNumber(answer.exitCode)
            ? Effect.succeed(answer.exitCode)
            : answer.exitCode

      const stdout = output.pipe(
        Stream.interruptWhen(Deferred.await(killed)),
        Stream.ensuring(answer.serve ? exit(0) : done),
      )

      const all = answer.all === undefined ? stdout : bytes(answer.all).pipe(Stream.ensuring(done))
      const unread = call.stdout === "ignore" || call.stdout === "inherit"

      if (!answer.serve)
        yield* Effect.forkDetach(
          (unread ? exitCode : Deferred.await(drained).pipe(Effect.andThen(exitCode))).pipe(Effect.flatMap(exit)),
        )

      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(pid),
        exitCode: Deferred.await(exited).pipe(Effect.map(ChildProcessSpawner.ExitCode)),
        isRunning: Effect.sync(() => running.has(pid)),
        kill: () => kill,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout,
        stderr: bytes(answer.stderr),
        all,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      })
    }),
  )

  return {
    spawner,
    layer: Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
    calls,
    alive: (pid) => running.has(pid),
  }
}
