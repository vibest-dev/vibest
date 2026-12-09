import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller, UserCaller } from "@vibest/protocol/middleware"
import { pageReply } from "@vibest/schema/page"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Load } from "../machine/load.ts"
import { Machines } from "../machine/machines.ts"
import { Remote } from "../machine/remote.ts"

export const MachineHandler = HttpApiBuilder.group(VibestApi, "server.machine", (handlers) =>
  Effect.gen(function* () {
    const machines = yield* Machines.Service
    const load = yield* Load.Service
    const remote = yield* Remote.Service

    return handlers
      .handle("machine.list", () =>
        UserCaller.use(() => machines.listing).pipe(Effect.map((data) => pageReply({ data }))),
      )
      .handle("machine.add", ({ payload: { name, target } }) => UserCaller.use(() => machines.add(name, target)))
      .handle("machine.load", ({ query: { machine } }) =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (Predicate.isTagged(caller, "Remote")) {
            if (caller.sessionId !== undefined)
              return yield* new Forbidden({ method: "machine.load", message: "only the user reads the load" })

            if (machine !== undefined)
              return yield* new Forbidden({ method: "machine.load", message: "a remote reads its own machine" })

            return yield* load.read()
          }

          if (!Predicate.isTagged(caller, "Cli"))
            return yield* new Forbidden({
              method: "machine.load",
              message: "only the user or another machine reads the load",
            })

          if (machine === undefined) return yield* load.read()

          return yield* machines.reading(machine)
        }),
      )
      .handle("machine.connect", ({ params: { machine } }) => UserCaller.use(() => machines.connect(machine)))
      .handle("machine.remove", ({ params: { machine } }) => UserCaller.use(() => remote.remove(machine)))
  }),
)
