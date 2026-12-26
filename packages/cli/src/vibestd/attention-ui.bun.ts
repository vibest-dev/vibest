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

    const clearIdle = () => {
      if (idleTimer === undefined) return
      clearTimeout(idleTimer)
      idleTimer = undefined
    }

    const retire = () => {
      clearIdle()
      const current = worker

      if (current === undefined) return
      worker = undefined
      current.onmessage = null
      current.onerror = null
      current.addEventListener("close", () => Bun.gc(true), { once: true })
      current.terminate()
    }

    const scheduleIdle = () => {
      clearIdle()
      idleTimer = setTimeout(retire, IDLE_MS)
      idleTimer.unref()
    }

    yield* Effect.addFinalizer(() => Effect.sync(retire))

    const runOne = (source: string) =>
      Effect.callback<AttentionUi.Compiled>((resume) => {
        clearIdle()
        const current = (worker ??= new Worker(WORKER))
        let settled = false

        current.onmessage = (event: MessageEvent<AttentionUi.Compiled>) => {
          if (settled) return
          settled = true
          current.onmessage = null
          current.onerror = null
          scheduleIdle()
          resume(Effect.succeed(event.data))
        }

        current.onerror = (event) => {
          if (settled) return
          settled = true
          retire()
          resume(Effect.succeed({ error: `the ui compiler failed: ${event.message}` }))
        }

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
