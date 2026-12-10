import { AttentionUi } from "@vibest/core/attention/ui"
import { Effect, Layer } from "effect"

export const WORKER = new URL("./attention-ui-worker.ts", import.meta.url)

const compile = (source: string) =>
  Effect.callback<AttentionUi.Compiled>((resume) => {
    const worker = new Worker(WORKER)

    worker.addEventListener("close", () => Bun.gc(true))

    worker.onmessage = (event: MessageEvent<AttentionUi.Compiled>) => {
      worker.terminate()
      resume(Effect.succeed(event.data))
    }

    worker.onerror = (event) => {
      worker.terminate()
      resume(Effect.succeed({ error: `the ui compiler failed: ${event.message}` }))
    }

    worker.postMessage(source)

    return Effect.sync(() => worker.terminate())
  })

export const layer = Layer.succeed(AttentionUi.Compiler, compile)
