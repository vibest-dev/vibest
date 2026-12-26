// Stands in for the servers of Google on a machine that is thrown away: nothing leaves it, no account is behind it.
// /tmp/delay.json [{"match": "fetchAdminControls", "ms": 3000, "status": 503}] answers the requests of that path late, or not well.
import fs from "node:fs"
import http2 from "node:http2"
import zlib from "node:zlib"

const LOG = "/tmp/out/google.log"
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const delay = () => { try { return JSON.parse(fs.readFileSync("/tmp/delay.json", "utf8")) } catch { return [] } }
const FLAGS = Object.entries(JSON.parse(fs.readFileSync("/tmp/flags.json", "utf8"))).map(([name, v]) => ({ name, ...(typeof v === "boolean" ? { boolValue: v } : typeof v === "string" ? { stringValue: v } : Number.isInteger(v) ? { intValue: String(v) } : typeof v === "number" ? { floatValue: v } : typeof v[0] === "number" ? { int32ListValue: { values: v } } : { stringListValue: { values: v } }) }))
const MODELS = Object.fromEntries([["gemini-4-neon-xhigh", "Gemini 4 Neon (XHigh)", "MODEL_PLACEHOLDER_M471"], ["gemini-4-neon-high", "Gemini 4 Neon (High)", "MODEL_PLACEHOLDER_M472"], ["gemini-2.5-flash", "Gemini 2.5 Flash", "MODEL_GOOGLE_GEMINI_2_5_FLASH"], ["gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite", "MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE"]].map(([id, displayName, model]) => [id, { displayName, model, maxTokens: 200000, maxOutputTokens: 8000, supportsThinking: true, recommended: true, apiProvider: "API_PROVIDER_GOOGLE_GEMINI", modelProvider: "MODEL_PROVIDER_GOOGLE", quotaInfo: { remainingFraction: 1, resetTime: "2099-01-01T00:00:00Z" } }]))
const tier = { id: "free-tier", name: "Antigravity", description: "A plan", userDefinedCloudaicompanionProject: false, isDefault: true }
const answers = [
  [/\/token$/, () => ({ access_token: "scripted", expires_in: 86400, token_type: "Bearer", scope: "https://www.googleapis.com/auth/cloud-platform" })],
  [/userinfo/i, () => ({ id: "1", sub: "1", email: "sam@fernway.example", verified_email: true, email_verified: true, name: "Sam Fern", given_name: "Sam", picture: "", userSettings: {}, regionCode: "US" })],
  [/tokeninfo/, () => ({ aud: "x", azp: "x", expires_in: "86400", email: "sam@fernway.example", scope: "https://www.googleapis.com/auth/cloud-platform" })],
  [/:loadCodeAssist/, () => ({ currentTier: tier, paidTier: tier, allowedTiers: [tier], cloudaicompanionProject: "scripted-project", gcpManaged: false })],
  [/:onboardUser/, () => ({ name: "x", done: true, response: { cloudaicompanionProject: { id: "scripted-project", name: "scripted-project", projectNumber: "1" } } })],
  [/:fetchAdminControls/, () => ({ adminControlsApplicable: false })],
  [/:fetchAvailableModels/, () => ({ models: MODELS, defaultAgentModelId: "gemini-4-neon-xhigh", agentModelSorts: [{ displayName: "Recommended", groups: [{ modelIds: Object.keys(MODELS) }] }] })],
  [/:listExperiments/, () => ({ experimentIds: [], flags: FLAGS })],
]

const server = http2.createSecureServer({ allowHTTP1: true, key: fs.readFileSync("/tmp/ca/key.pem"), cert: fs.readFileSync("/tmp/ca/cert.pem") }, async (request, response) => {
  const chunks = []
  for await (const part of request) chunks.push(part)
  const packed = Buffer.concat(chunks)
  const raw = request.headers["content-encoding"] === "gzip" ? zlib.gunzipSync(packed) : packed
  const host = request.headers[":authority"] ?? request.headers.host
  const type = request.headers["content-type"] ?? ""
  const pathname = request.url.split("?")[0]
  const turn = /enerateContent/.test(pathname)
  const rule = turn ? undefined : delay().find((r) => (host + request.url).includes(r.match))
  const ms = rule?.ms ?? 0
  fs.appendFileSync(LOG, JSON.stringify({ at: Date.now(), host, method: request.method, path: request.url.slice(0, 200), type, ms, status: rule?.status, trial: turn ? Number([...raw.toString().matchAll(/project number (\d+)\./g)].at(-1)?.[1]) : undefined, body: /json/.test(type) ? raw.toString().slice(0, 300) : raw.length }) + "\n")
  if (ms) await sleep(ms)
  if (rule?.status) { response.writeHead(rule.status, { "content-type": "application/json" }); return response.end(JSON.stringify({ error: { code: rule.status, message: "scripted", status: "UNAVAILABLE" } })) }
  try {
    if (/grpc/.test(type)) {
      response.writeHead(200, { "content-type": type, trailer: "grpc-status" })
      response.write(Buffer.alloc(5))
      response.addTrailers({ "grpc-status": "0" })
      return response.end()
    }
    if (/protobuf/.test(type)) { response.writeHead(200, { "content-type": type }); return response.end() }
    if (/enerateContent/.test(pathname)) {
      const body = JSON.parse(raw.toString() || "{}")
      const wrapped = body.request !== undefined
      const stream = /:streamGenerateContent/.test(pathname)
      const answer = await fetch("http://127.0.0.1:8931/v1beta/models/x:" + (stream ? "streamGenerateContent" : "generateContent"), { method: "POST", body: JSON.stringify(wrapped ? body.request : body) })
      const text = await answer.text()
      response.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" })
      if (!wrapped) return response.end(text)
      return response.end(stream ? text.replace(/^data: (.*)$/gm, (_, json) => 'data: {"response":' + json + ',"traceId":"x"}') : '{"response":' + text + "}")
    }
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(answers.find(([path]) => path.test(pathname))?.[1]() ?? {}))
  } catch (error) { fs.appendFileSync(LOG, JSON.stringify({ error: String(error) }) + "\n"); response.end() }
})
process.on("uncaughtException", (error) => fs.appendFileSync(LOG, JSON.stringify({ uncaught: String(error) }) + "\n"))
server.on("sessionError", () => {})
server.on("tlsClientError", (error) => fs.appendFileSync(LOG, JSON.stringify({ tls: String(error).slice(0, 200) }) + "\n"))
server.listen(443, "127.0.0.1", () => console.log("google stands in"))
