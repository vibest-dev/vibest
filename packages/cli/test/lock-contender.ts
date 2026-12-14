import { Effect } from "effect"

import { server } from "../src/vibestd/host.bun.ts"

const held = await Effect.runPromise(Effect.scoped(server.lock(process.argv[2]!)))

console.log(held !== undefined ? "ACQUIRED" : "BUSY")
