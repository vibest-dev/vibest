import { MachineName } from "@vibest/schema/id"
import {
  AlreadyAdded,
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
    .pipe(
      described("List machines", "user", {
        codemode: "offered",
        cli: {
          output: "page",
          about:
            "The machines this vibestd connects to, a page: {data, cursor}: connection, runtimes and whether this machine shows their terminals. vibest machine load reads one's load. Only the user runs this",
        },
      }),
    ),
  HttpApiEndpoint.post("machine.add", "/api/machine", {
    payload: Schema.Struct({ name: MachineName, target: Schema.String }),
    success: MachineAddSuccess,
    error: [Forbidden, MachineFailed, MachineUnavailable, MachineIncompatible, AlreadyAdded],
  })
    .middleware(UserMiddleware)
    .pipe(described("Add machine", "user")),
  HttpApiEndpoint.get("machine.load", "/api/machine/load", {
    query: Schema.Struct({ machine: Schema.optional(MachineName) }),
    success: MachineLoad,
    error: [Forbidden, MachineNotFound, MachineUnavailable, MachineIncompatible],
  }).pipe(
    described("Read machine load", ["cli", "remote"], {
      codemode: "offered",
      cli: {
        output: "object",
        about: "A machine's load: cores, CPU in use, memory and working executions",
        fields: { machine: "The machine to read, as vibest machine list names it. Default: this one" },
      },
    }),
  ),
  HttpApiEndpoint.post("machine.connect", "/api/machine/:machine/connect", {
    params: Schema.Struct({ machine: MachineName }),
    success: MachineInfo,
    error: [Forbidden, MachineNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(described("Connect to machine now", "user")),
  HttpApiEndpoint.delete("machine.remove", "/api/machine/:machine", {
    params: Schema.Struct({ machine: MachineName }),
    success: Schema.Struct({ notes: Schema.Array(MachineNote) }),
    error: [Forbidden, MachineNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(
      described("Remove machine", "user", {
        cli: {
          output: "object",
          about:
            "Forget a machine and stop its connection. Agents there keep running; adding it again delivers their results. Only the user runs this",
          args: ["machine"],
          fields: { machine: "The machine, as vibest machine list names it" },
        },
      }),
    ),
)

export type MachineEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const MachineGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "machine" }))
