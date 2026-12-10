import { MachineName } from "@vibest/schema/id"
import {
  Machine,
  MachineAlreadyAdded,
  MachineFailed,
  MachineIncompatible,
  MachineLoad,
  MachineUnavailable,
  MachineNotFound,
} from "@vibest/schema/machine"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.machine").add(
  HttpApiEndpoint.get("machine.list", "/api/machine", {
    success: Page("MachinePage", Machine.Info),
    error: [Forbidden],
  })
    .middleware(UserMiddleware)
    .pipe(described("List machines", "user", { codemode: "offered" })),
  HttpApiEndpoint.post("machine.add", "/api/machine", {
    payload: Machine.AddInput,
    success: Machine.Added,
    error: [Forbidden, MachineFailed, MachineUnavailable, MachineIncompatible, MachineAlreadyAdded],
  })
    .middleware(UserMiddleware)
    .pipe(described("Add machine", "user", { here: "link" })),
  HttpApiEndpoint.get("machine.load", "/api/machine/load", {
    query: Schema.Struct({ machine: Schema.optional(MachineName) }),
    success: MachineLoad,
    error: [Forbidden, MachineNotFound, MachineUnavailable, MachineIncompatible],
  }).pipe(described("Read machine load", "cli", { codemode: "offered" })),
  HttpApiEndpoint.post("machine.connect", "/api/machine/:machine/connect", {
    params: Schema.Struct({ machine: MachineName }),
    success: Machine.Info,
    error: [Forbidden, MachineNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(described("Connect to machine now", "user", { here: "link" })),
  HttpApiEndpoint.delete("machine.remove", "/api/machine/:machine", {
    params: Schema.Struct({ machine: MachineName }),
    success: Machine.Removed,
    error: [Forbidden, MachineNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(described("Remove machine", "user", { here: "link" })),
)

export type MachineEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const MachineGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "machine",
      description: "Other machines this vibestd reaches over ssh: list, add, load, connect, remove",
    }),
  )
