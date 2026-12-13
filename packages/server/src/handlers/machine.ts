import { Machines } from "@vibest/core/machine/machines"
import { Remote } from "@vibest/core/machine/remote"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Name as MachineName } from "@vibest/schema/machine"
import { pageReply } from "@vibest/schema/page"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Load } from "../machine/load.ts"

export const MachineHandler = HttpApiBuilder.group(VibestApi, "server.machine", (handlers) =>
  Effect.gen(function* () {
    const machines = yield* Machines.Service
    const load = yield* Load.Service
    const remote = yield* Remote.Service

    return handlers
      .handle("machine.list", () => machines.listing.pipe(Effect.map((data) => pageReply({ data }))))
      .handle("machine.add", ({ payload: { name, target } }) => machines.add(name, target))
      .handle("experimental.machine.load", ({ query: { machine } }) =>
        Effect.gen(function* () {
          if (machine === undefined) return yield* load.read()

          if (Predicate.isTagged(yield* Caller, "Remote"))
            return yield* new Forbidden({
              method: "experimental.machine.load",
              message: "a remote reads its own machine",
            })

          return yield* machines.reading(machine)
        }),
      )
      .handle("machine.connect", ({ params: { machine } }) => machines.connect(machine))
      .handle("machine.remove", ({ params: { machine } }) =>
        Effect.map(remote.remove(machine), (removed) => ({ ...removed, machine: MachineName.make(removed.machine) })),
      )
  }),
)
