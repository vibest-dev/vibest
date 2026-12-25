import { ManagedRuntime } from "effect"

import { promiseApi, remoteLayer } from "./src/api.ts"
import { problemOf } from "./src/connection-problem.ts"
import { LiveStore } from "./src/live.ts"
import { signIn } from "./src/pairing.ts"

const say = (text: string) => console.log(new Date().toISOString().slice(11, 23), text)
const link = process.argv[2]!
const again = () => signIn(link, "Walk phone").then(() => "signed in twice", (error: Error) => error.message)

const computer = await signIn(link, "Walk phone")
say(`signed in to ${computer.name}, ${computer.url}`)
say(`the same link again: ${await again()}`)

const relay: { live?: LiveStore } = {}
const runtime = ManagedRuntime.make(remoteLayer(computer, { expired: () => relay.live?.signedOut() }))
const live = new LiveStore(promiseApi(runtime), (item) => say(`event ${item.type}`), undefined, undefined, (failure) => {
  say(`failure: ${failure instanceof Error ? failure.message : failure.status}`)

  return problemOf(failure, computer)
})
relay.live = live
let last = ""
live.subscribe(() => {
  const { note, sessions } = live.getSnapshot()
  const line = `${note === "" ? "connected" : note}, ${sessions.length} sessions${live.problem === null ? "" : `, ${live.problem.type}: ${live.problem.message}`}`
  if (line !== last) say(line)
  last = line
})
await live.start()
say(live.expired ? "signed out" : "stopped")
await runtime.dispose()
