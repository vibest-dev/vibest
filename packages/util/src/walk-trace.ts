import fs from "node:fs"

export const walkTrace = (event: string, started?: number) => {
  const now = Date.now()
  fs.appendFileSync(
    "/tmp/vibest-walk-trace.log",
    `${now} vibestd/${process.pid} ${started === undefined ? "" : `[${now - started} ms] `}${event}\n`,
  )
}
