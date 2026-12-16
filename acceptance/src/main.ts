import { seed } from "./seed.ts"
import { Slot } from "./slot.ts"

const USAGE =
  "usage: bun acceptance/src/main.ts seed|restore|start|stop|remove <slot> [--app] | exec <slot> <dir in work/> <command…>"

const [command, name, ...rest] = process.argv.slice(2)

if (command === undefined || name === undefined) {
  console.error(USAGE)
  process.exit(2)
}

const slot = new Slot(name)
const began = performance.now()

const run = () => {
  switch (command) {
    case "seed":
      return seed(slot)
    case "restore":
      return slot.restore()
    case "start":
      return slot.start({ app: rest.includes("--app") })
    case "stop":
      return slot.stop()
    case "remove":
      return slot.remove()
    case "exec":
      return slot.exec(rest[0] ?? ".", rest.slice(1))
    default:
      console.error(USAGE)
      process.exit(2)
  }
}

await run()

if (command !== "exec") console.error(`${command} ${slot.root}: ${Math.round(performance.now() - began)} ms`)
