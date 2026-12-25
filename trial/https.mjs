import fs from "node:fs"
import http from "node:http"
import https from "node:https"

const dir = process.env.PRETEND
const read = (name) => fs.readFileSync(`${dir}/${name}`, "utf8")

https
  .createServer({ key: read("key.pem"), cert: read("cert.pem") }, (req, res) => {
    const target = JSON.parse(read("tailscale.json")).serve["443"]
    const kept = Object.entries(req.headers).filter(([name]) => !/^(x-forwarded-|tailscale-)/.test(name))
    const forwarded = { "x-forwarded-host": req.headers.host, "x-forwarded-for": "100.64.0.7", "x-forwarded-proto": "https" }
    const failed = () => (res.headersSent ? res.destroy() : res.writeHead(502).end())

    if (target === undefined) return failed()
    const up = http.request(
      `${target}${req.url}`,
      { method: req.method, headers: { ...Object.fromEntries(kept), ...forwarded }, agent: false },
      (answer) => {
        res.writeHead(answer.statusCode, answer.headers)
        res.flushHeaders()
        answer.pipe(res)
        answer.on("error", failed)
      },
    )
    up.on("error", failed)
    res.on("close", () => up.destroy())
    req.pipe(up)
  })
  .listen(443, "127.0.0.1", () => console.log("serving"))
