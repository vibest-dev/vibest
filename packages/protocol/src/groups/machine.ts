import { MachineName } from "@vibest/schema/id"
import {
  MachineAlreadyAdded,
  MachineFailed,
  MachineIncompatible,
  MachineInfo,
  MachineLoad,
  MachineNote,
  MachineUnavailable,
  MachineNotFound,
} from "@vibest/schema/machine"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"
import { MachineAddSuccess } from "../payloads.ts"

const endpoints = HttpApiGroup.make("server.machine").add(
  HttpApiEndpoint.get("machine.list", "/api/machine", {
    success: Page("MachinePage", MachineInfo),
    error: [Forbidden],
  })
    .middleware(UserMiddleware)
    .pipe(described("List machines", "user", { codemode: "offered" })),
  HttpApiEndpoint.post("machine.add", "/api/machine", {
    payload: Schema.Struct({ name: MachineName, target: Schema.String }),
    success: MachineAddSuccess,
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
    success: MachineInfo,
    error: [Forbidden, MachineNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(described("Connect to machine now", "user", { here: "link" })),
  HttpApiEndpoint.delete("machine.remove", "/api/machine/:machine", {
    params: Schema.Struct({ machine: MachineName }),
    success: Schema.Struct({ notes: Schema.Array(MachineNote) }),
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
