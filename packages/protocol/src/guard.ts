import { HttpApiMiddleware } from "effect/http-api"

import { Forbidden } from "./errors.ts"
import type { AgentCaller, Caller, UserCaller } from "./middleware.ts"

export class User extends HttpApiMiddleware.Service<User, { requires: Caller; provides: UserCaller }>()(
  "vibest/Guard/User",
  { error: [Forbidden] },
) {}

export class Agent extends HttpApiMiddleware.Service<Agent, { requires: Caller; provides: AgentCaller }>()(
  "vibest/Guard/Agent",
  { error: [Forbidden] },
) {}
