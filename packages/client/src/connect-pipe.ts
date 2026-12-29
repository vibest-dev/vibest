import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiClient } from "effect/http-api"
import type * as Socket from "effect/socket/Socket"

import { PIPE_BASE, pipeHttpClient } from "./pipe.ts"

export const connectPipe = (socket: Socket.Socket) =>
  pipeHttpClient(socket).pipe(
    Effect.flatMap((httpClient) => HttpApiClient.makeWith(VibestApi, { httpClient, baseUrl: PIPE_BASE })),
  )
