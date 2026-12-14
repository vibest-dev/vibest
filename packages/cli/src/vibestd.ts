import { run } from "./vibestd/bun.ts"

export const runVibestd = (argv: ReadonlyArray<string> = process.argv.slice(2)) => {
  if (argv.length > 0) {
    process.stderr.write("vibestd takes no arguments; start it with vibest server start\n")
    process.exitCode = 2

    return
  }

  run()
}
