import { InMemoryTransport, isInitializeRequest, isJSONRPCRequest } from "@modelcontextprotocol/client"
import { App } from "@vibest/core/app"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { Effect, FileSystem, Layer, Path } from "effect"
import { describe, expect, it } from "vitest"

import { McpClient } from "../src/client.ts"
import { noProcess, noSecrets, processesOf } from "./support.ts"

const injectedVersion = "9.9.9-injected"

describe("MCP initialize handshake", () => {
  it("sends the injected running version on the initialize request stdio and HTTP both use", async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    let clientInfo: { readonly name: string; readonly version: string } | undefined

    serverTransport.onmessage = (message) => {
      if (!isJSONRPCRequest(message) || !isInitializeRequest(message)) return

      clientInfo = { name: message.params.clientInfo.name, version: message.params.clientInfo.version }

      void serverTransport.send({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion: message.params.protocolVersion,
          capabilities: {},
          serverInfo: { name: "handshake", version: "1" },
        },
      })
    }

    await Effect.runPromise(
      Effect.scoped(
        McpClient.connect({
          server: "handshake",
          config: { type: "attached", transport: clientTransport },
          directory: "/tmp",
        }),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            FileSystem.layerNoop({}),
            Path.layer,
            noProcess.layer,
            noSecrets,
            fakeRandom,
            processesOf(noProcess),
            Layer.succeed(App.Service, { version: injectedVersion }),
          ),
        ),
      ),
    )

    expect(clientInfo).toEqual({ name: "vibest", version: injectedVersion })
  })
})
