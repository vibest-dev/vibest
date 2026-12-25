import { Effect, Sink, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"

export const fakeHandle = (
  stdout: Stream.Stream<Uint8Array>,
  options: {
    readonly pid?: number
    readonly exitCode?: Effect.Effect<number>
    readonly all?: Stream.Stream<Uint8Array>
  } = {},
) =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(options.pid ?? 1),
    exitCode: Effect.map(options.exitCode ?? Effect.succeed(0), (code) => ChildProcessSpawner.ExitCode(code)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout,
    stderr: Stream.empty,
    all: options.all ?? stdout,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  })
