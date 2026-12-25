import http from "node:http"

import { BunHttpServer } from "@effect/platform-bun"
import { served } from "@vibest/cli/fakes/rpc-helpers"
import { makePluginLoader } from "@vibest/cli/vibestd/plugin-loader.bun"
import { PluginLoader } from "@vibest/core/plugin"
import * as TcpListener from "@vibest/server/tcp-listener"
import { WebAssets } from "@vibest/server/web-assets"
import { Context, Deferred, Duration, Effect, Layer, Predicate } from "effect"

const listenerDeps = Layer.merge(
  Layer.succeed(TcpListener.ListenerLayer, (port: number) =>
    BunHttpServer.layerServer({
      hostname: "127.0.0.1",
      port,
      gracefulShutdownTimeout: Duration.millis(100),
    }),
  ),
  Layer.succeed(PluginLoader, makePluginLoader()),
).pipe(
  Layer.merge(
    WebAssets.testLayer({ "index.html": "<!doctype html><title>vibest</title>", "assets/app-1a2b.js": "export {}" }),
  ),
)

export const servedWithTcp = (
  options?: Parameters<typeof served>[0],
  ready?: Deferred.Deferred<TcpListener.Endpoint>,
) => {
  const base = served(options)
  const listener = TcpListener.layer.pipe(Layer.provide(listenerDeps), Layer.provide(base))

  return Layer.merge(
    ready === undefined
      ? listener
      : listener.pipe(Layer.tap((context) => Deferred.succeed(ready, Context.get(context, TcpListener.Service)))),
    base,
  )
}

export const httpRequest = (
  address: string | number,
  method: string,
  path: string,
  headers: http.OutgoingHttpHeaders,
  body?: string,
) =>
  Effect.promise(
    (signal) =>
      new Promise<{
        readonly status: number
        readonly body: string
        readonly headers: http.IncomingHttpHeaders
      }>((resolve, reject) => {
        const req = http.request(
          {
            ...(Predicate.isString(address) ? { socketPath: address } : { hostname: "127.0.0.1", port: address }),
            method,
            path,
            signal,
            headers: { ...(body !== undefined && { "content-type": "application/json" }), ...headers },
          },
          (res) => {
            let text = ""
            res.setEncoding("utf8")
            res.on("data", (chunk: string) => {
              text += chunk
            })
            res.on("error", reject)
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text, headers: res.headers }))
          },
        )

        req.on("error", reject)
        req.end(body)
      }),
  )
