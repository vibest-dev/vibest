import { BunPath, BunSocket } from "@effect/platform-bun"
import { Layer } from "effect"

import { SocketConnector } from "./socket-connector.js"
import { layerSocketHost } from "./socket-host.bun.js"

export const layerSocketConnector = Layer.succeed(SocketConnector, (endpoint) => BunSocket.makeNet({ path: endpoint }))

export { layerSocketHost }

export const layer = Layer.mergeAll(layerSocketConnector, layerSocketHost, BunPath.layer)
