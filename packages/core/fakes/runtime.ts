import * as VibestPlugin from "@vibest/plugin/builtin"
import { Effect, Stream } from "effect"

export const unusedRuntime = (
  id: string,
  caller: VibestPlugin.Runtime.RuntimeCaller | undefined,
  overrides: Partial<VibestPlugin.Runtime.RuntimeDefinition> = {},
): VibestPlugin.Runtime.RuntimeDefinition => {
  const unused = () => Effect.die(new Error(`runtime ${id} is only a caller`))

  return {
    id,
    ...(caller !== undefined && { caller }),
    status: () => Effect.succeed({ status: "online" }),
    open: unused,
    send: unused,
    read: unused,
    process: unused,
    close: unused,
    events: Stream.empty,
    ...overrides,
  }
}
