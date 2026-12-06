import net from "node:net"
import path from "node:path"

import { PROTOCOL } from "../../../packages/schema/src/version.ts"
import type { Check } from "../check.ts"
import { expect } from "../world.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "D5-wire",
    title:
      "a partial request gets no reply and leaves vibestd serving; completion prints a script and refuses an unknown shell",
    run: async (w) => {
      await w.ok(["server", "start"])
      const sock = path.join(w.vibestHome, "vibest.sock")

      const partial = await new Promise<string>((resolve, reject) => {
        const socket = net.createConnection(sock)
        let data = ""

        socket.on("data", (chunk: Buffer) => {
          data += chunk.toString("utf8")
        })
        socket.on("error", reject)
        socket.on("connect", () => {
          socket.write(
            `GET /api/daemon/ping HTTP/1.1\r\nHost: vibest\r\nvibest-protocol: ${PROTOCOL}\r\nvibest-caller: cli\r\n`,
          )
          setTimeout(() => {
            socket.destroy()
            resolve(data)
          }, 400)
        })
      })

      expect(partial === "", `an unfinished request was answered: ${partial.slice(0, 200)}`)
      const status = await w.ok(["status"])
      expect(status.includes('"status":"running"'), `vibestd after the partial request: ${status}`)

      const zsh = await w.vibest(["completion", "zsh"])
      expect(zsh.code === 0 && zsh.stdout.startsWith("#compdef vibest\n"), `completion zsh: ${zsh.stdout.slice(0, 80)}`)
      const tcsh = await w.vibest(["completion", "tcsh"])
      expect(tcsh.code !== 0 && !tcsh.stdout.includes("#compdef"), `completion tcsh: ${tcsh.stdout}${tcsh.stderr}`)
    },
  },
]

export default checks
