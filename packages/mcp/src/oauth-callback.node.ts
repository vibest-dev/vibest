import http from "node:http"

import { Effect, FiberSet, Layer, Predicate } from "effect"

import { McpOAuthCallback } from "./oauth-callback.ts"

const listen = (options: McpOAuthCallback.Options) =>
  Effect.gen(function* () {
    const run = yield* FiberSet.makeRuntime<never, void, never>()

    const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1")

      if (reqUrl.pathname !== options.redirectPath) {
        res.writeHead(404).end("Not found")

        return
      }

      const errorParam = reqUrl.searchParams.get("error_description") ?? reqUrl.searchParams.get("error")

      if (errorParam) {
        res.writeHead(400).end(`OAuth error: ${errorParam}`)

        return
      }

      const returnedState = reqUrl.searchParams.get("state")
      const code = reqUrl.searchParams.get("code")

      if (returnedState !== options.expectedState || !code) {
        res.writeHead(400).end("Invalid OAuth state or missing code")

        return
      }

      const rawHost = (req.headers.host ?? "").split(":")[0]?.toLowerCase()
      const host = rawHost === "localhost" ? "localhost" : "127.0.0.1"

      run(
        options.onCallback(code, reqUrl.searchParams.get("iss") ?? undefined, host).pipe(
          Effect.match({
            onFailure: (error) => {
              res.writeHead(400, { "content-type": "text/plain" }).end(`Authorization failed: ${error.message}`)
            },
            onSuccess: () => {
              res
                .writeHead(200, { "content-type": "text/plain" })
                .end("Authorization complete. You may close this tab.")
            },
          }),
        ),
      )
    }

    const server = yield* Effect.acquireRelease(
      Effect.callback<http.Server | undefined>((resume) => {
        const srv = http.createServer(handle)
        srv.once("error", () => resume(Effect.succeed(undefined)))
        srv.listen(options.requestedPort, "127.0.0.1", () => resume(Effect.succeed(srv)))
      }),
      (srv) => Effect.sync(() => srv?.close()),
    )

    const address = server?.address()

    return address && !Predicate.isString(address) ? { port: address.port } : undefined
  })

export const layer = Layer.succeed(McpOAuthCallback.Service, McpOAuthCallback.Service.of({ listen }))
