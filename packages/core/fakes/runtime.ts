import * as VibestPlugin from "@vibest/plugin/builtin"
import { Effect, Stream } from "effect"

const online: VibestPlugin.Runtime.RuntimeEvent = { type: "runtime", status: { status: "online" } }

export const onlineEvents = Stream.make(online).pipe(Stream.concat(Stream.never))

export const unusedRuntime = (
  id: string,
  caller: VibestPlugin.Runtime.RuntimeCaller | undefined,
  overrides: Partial<VibestPlugin.Runtime.RuntimeDefinition> = {},
): VibestPlugin.Runtime.RuntimeDefinition => {
  const unused = () => Effect.die(new Error(`runtime ${id} is only a caller`))

  return {
    id,
    ...(caller !== undefined && { caller }),
    open: unused,
    send: unused,
    read: unused,
    process: unused,
    close: unused,
    events: onlineEvents,
    ...overrides,
  }
}
