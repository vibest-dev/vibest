// Stands between a client and vibestd and writes down what goes over the line, a row for each piece: when, which way, the
// request it belongs to, and its bytes. node count.mjs <port or socket to listen on> <port or socket of vibestd> <log>
import fs from "node:fs"
import http from "node:http"

const [listen, vibestd, log] = process.argv.slice(2)
const isPort = (where) => /^\d+$/.test(where)
const note = (...row) => fs.appendFileSync(log, JSON.stringify([Date.now(), ...row]) + "\n")
const sizeOf = (headers) => headers.reduce((n, text) => n + text.length + 2, 2)

const server = http.createServer((request, response) => {
  const { method, rawHeaders } = request
  const url = request.url.replace(/token=[^&]+/, "token=…")
  const headers = { ...request.headers, ...(isPort(vibestd) && { host: `127.0.0.1:${vibestd}` }) }
  const to = isPort(vibestd) ? { host: "127.0.0.1", port: Number(vibestd) } : { socketPath: vibestd }

  const further = http.request({ ...to, method, path: request.url, headers }, (answer) => {
    note("down", method, url, sizeOf(answer.rawHeaders), answer.statusCode)
    response.writeHead(answer.statusCode, answer.rawHeaders)
    response.flushHeaders()
    answer.on("data", (piece) => {
      note("down", method, url, piece.length)
      response.write(piece)
    })
    answer.on("end", () => response.end())
    answer.on("error", () => response.destroy())
  })

  note("up", method, url, request.url.length + sizeOf(rawHeaders))
  request.on("data", (piece) => {
    note("up", method, url, piece.length)
    further.write(piece)
  })
  request.on("end", () => further.end())
  response.on("close", () => further.destroy())
  further.on("error", () => response.destroy())
})

server.listen(...(isPort(listen) ? [Number(listen), "127.0.0.1"] : [listen]))
