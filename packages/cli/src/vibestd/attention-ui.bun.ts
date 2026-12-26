import { AttentionUi } from "@vibest/core/attention/ui"
import { Effect, Layer, Semaphore } from "effect"

export const WORKER = new URL("./attention-ui-worker.ts", import.meta.url)

const IDLE_MS = 30_000

export const layer = Layer.effect(
  AttentionUi.Compiler,
  Effect.gen(function* () {
    const lock = yield* Semaphore.make(1)
    let worker: Worker | undefined
    let idleTimer: ReturnType<typeof setTimeout> | undefined

    const retire = () => {
      clearTimeout(idleTimer)
      idleTimer = undefined
      const current = worker

      if (current === undefined) return
      worker = undefined
      current.onmessage = null
      current.onerror = null
      current.addEventListener("close", () => Bun.gc(true), { once: true })
      current.terminate()
    }

    yield* Effect.addFinalizer(() => Effect.sync(retire))

    const runOne = (source: string) =>
      Effect.callback<AttentionUi.Compiled>((resume) => {
        clearTimeout(idleTimer)
        idleTimer = undefined
        const current = (worker ??= new Worker(WORKER))
        let settled = false

        const finish = (result: AttentionUi.Compiled, keep: boolean) => {
          if (settled) return
          settled = true

          if (keep) {
            current.onmessage = null
            current.onerror = null
            idleTimer = setTimeout(retire, IDLE_MS)
            idleTimer.unref()
          } else retire()

          resume(Effect.succeed(result))
        }

        current.onmessage = (event: MessageEvent<AttentionUi.Compiled>) => finish(event.data, true)
        current.onerror = (event) => finish({ error: `the ui compiler failed: ${event.message}` }, false)
        current.postMessage(source)

        return Effect.sync(() => {
          if (settled) return
          settled = true
          retire()
        })
      })

    return (source: string) => lock.withPermits(1)(runOne(source))
  }),
)
