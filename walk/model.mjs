import fs from "node:fs"
import http from "node:http"

const run = (command) => ({ name: "run_command", args: { CommandLine: command, toolSummary: "Trial command", WaitMsBeforeAsync: 5000 } })
const SCRIPTS = {
  "spawn-helper": [run("vibest run --harness agy --runtime hc -- helper-wait")],
  "helper-wait": [{ mail: true }],
  "helper-mail": [run("echo mail > /tmp/mail.txt")],
  "plan-review": [{ plan: "1. Ask for all stock at once." }],
  "plan-again": [{ plan: "1. Ask for all stock at once.\n2. Cache it for a minute." }],
  "plan-third": [{ plan: "1. Ask for all stock at once.\n2. Cache it for a minute.\n3. Log each miss." }],
  "go-ahead": [run("echo go > /tmp/go.txt")],
  "go-again": [run("echo go > /tmp/go2.txt")],
  "go-third": [run("echo go > /tmp/go3.txt")],
}
const KEY = new RegExp("\\b(" + Object.keys(SCRIPTS).join("|") + ")\\b")
let calls = 0

const released = async () => {
  for (let n = 0; n < 600 && !fs.existsSync("/tmp/out/release"); n++) await new Promise((r) => setTimeout(r, 200))
}

const next = async (body) => {
  const all = JSON.stringify(body)
  const parts = (body.contents ?? []).flatMap((m, at) => (m.parts ?? []).map((p) => ({ ...p, role: m.role, at })))
  const last = parts.findLast((p) => p.role !== "model" && p.text !== undefined && KEY.test(p.text))
  if ((body.tools ?? []).length === 0) return { text: "Plans" }
  if (last === undefined) return { text: "NOTHING-TO-DO" }
  const key = last.text.match(new RegExp(KEY, "g")).at(-1)
  const first = parts.findIndex((p) => p.role !== "model" && p.text !== undefined && p.text.includes(key))
  const done = parts.slice(first).filter((p) => p.functionResponse !== undefined).length
  const step = SCRIPTS[key][done]
  const seen = { key, done, last: last.text.slice(-240) }
  if (step === undefined) return { ...seen, text: "DONE-" + key }
  if (step.mail) {
    await released()
    return { ...seen, call: run("vibest send " + fs.readFileSync("/tmp/out/creator", "utf8").trim() + " -- helper-mail") }
  }
  if (step.plan) {
    const brain = /\/[^"\s\\]*antigravity-cli\/brain\/[0-9a-f-]{36}/.exec(all)?.[0]
    return { ...seen, call: { name: "write_file", args: { Path: brain + "/implementation_plan.md", Content: "# Plan\n\n" + step.plan + "\n", ArtifactMetadata: { Summary: "The plan", UserFacing: true, RequestFeedback: true } } } }
  }
  return { ...seen, call: step }
}

http.createServer(async (req, res) => {
  let text = ""
  for await (const part of req) text += part
  const url = req.url ?? ""
  const body = text ? JSON.parse(text) : {}
  if (/enerateContent/.test(url)) {
    const { key, done, last, ...answer } = await next(body)
    const responses = (body.contents ?? []).flatMap((m) => m.parts ?? []).filter((p) => p.functionResponse).map((p) => p.functionResponse)
    fs.appendFileSync("/tmp/out/model.log", JSON.stringify({ at: new Date().toISOString(), key, done, last, answer, response: responses.at(-1) }) + "\n")
    const parts = answer.call ? [{ functionCall: { id: "fc_" + ++calls, ...answer.call }, thoughtSignature: "c2ln" }] : [{ text: answer.text }]
    const out = { candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 80, totalTokenCount: 1280 }, modelVersion: "local" }
    const stream = /:streamGenerateContent/.test(url)
    res.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" })
    return res.end(stream ? "data: " + JSON.stringify(out) + "\n\n" : JSON.stringify(out))
  }
  if (/:countTokens/.test(url)) { res.writeHead(200, { "content-type": "application/json" }); return res.end('{"totalTokens":1200}') }
  if (/models/.test(url)) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ models: [{ name: "models/gemini-4-argon", displayName: "Local", inputTokenLimit: 200000, outputTokenLimit: 8000, supportedGenerationMethods: ["generateContent"] }] })) }
  res.writeHead(404).end("{}")
}).listen(8931, "127.0.0.1", () => console.log("model ready"))
