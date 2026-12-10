import { server } from "@vibest/platform-bun/bun"
import { Effect } from "effect"

const held = await Effect.runPromise(Effect.scoped(server.lock(process.argv[2]!)))

console.log(held !== undefined ? "ACQUIRED" : "BUSY")
