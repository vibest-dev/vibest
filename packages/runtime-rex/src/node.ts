import net from "node:net"
import os from "node:os"

import { Effect, Layer } from "effect"
import * as Socket from "effect/socket/Socket"
import { WebSocket } from "ws"

import { connectWith, OPEN_TIMEOUT, type OpenSocket, RexConnector, SUBPROTOCOL } from "./client.ts"

const webSocket: OpenSocket = (socketPath, onRefused) =>
  Socket.fromWebSocket(
    Effect.acquireRelease(
      Effect.sync(() => {
        const ws = new WebSocket("ws://localhost/api/control", SUBPROTOCOL, {
          createConnection: () => net.createConnection(socketPath),
          perMessageDeflate: false,
        })

        ws.on("unexpected-response", (_request, response) => {
          onRefused(`HTTP/${response.httpVersion} ${response.statusCode} ${response.statusMessage}`)
          ws.terminate()
        })

        return ws
      }),
      (ws) => Effect.sync(() => ws.close(1000)),
    ),
    { openTimeout: OPEN_TIMEOUT },
  )

export const layer = Layer.sync(RexConnector, () => {
  const platform = os.platform()

  return {
    host: { platform, home: os.homedir(), uid: os.userInfo().uid },
    connect: connectWith(webSocket, platform === "darwin" ? "macos" : platform),
  }
})
