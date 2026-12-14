import { stdioSocket } from "@vibest/client/pipe"
import type { Line } from "@vibest/server/environment/line"
import { Effect } from "effect"

const theExitSaysWhyTheLineEnded = () => undefined

export const transport: Line.EnvironmentTransport["Service"] = (argv) =>
  Effect.acquireRelease(
    Effect.try({
      try: () => Bun.spawn([...argv], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env } }),
      catch: (e) => (e instanceof Error ? e : new Error(String(e))),
    }),
    (proc) => Effect.sync(() => proc.kill()),
  ).pipe(
    Effect.flatMap((proc) => {
      const stderr = new Response(proc.stderr).text().catch(() => "")
      const exited = Effect.promise(async () => ({ code: (await proc.exited) ?? undefined, stderr: await stderr }))

      const writable = new WritableStream<Uint8Array>({
        write: (chunk) =>
          Promise.resolve()
            .then(async () => {
              proc.stdin.write(chunk)
              await proc.stdin.flush()
            })
            .catch(theExitSaysWhyTheLineEnded),
        close: async () => {
          await proc.stdin.end()
        },
      })

      return Effect.map(stdioSocket({ readable: proc.stdout, writable }), (socket) => ({ socket, exited }))
    }),
  )
