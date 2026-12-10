import { Identity } from "@vibest/core/identity"
import { LayerNode } from "@vibest/util/layer-node"

import * as Server from "./server.ts"
import { services } from "./services.ts"
import * as TcpListener from "./tcp-listener.ts"

export const server = <E = never>(beforeListen?: LayerNode.Graph<never, E>) =>
  LayerNode.group([Identity.node, services, Server.makeNode(beforeListen), TcpListener.node])
