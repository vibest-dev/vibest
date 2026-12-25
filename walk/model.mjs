import fs from "node:fs"
import http from "node:http"

const color = { question: "Which color?", options: ["Blue", "Red"] }
const sizes = { question: "Which sizes?", options: ["Small", "Large", "Huge"], is_multi_select: true }
const run = (command) => ({ name: "run_command", args: { CommandLine: command, toolSummary: "Trial command", WaitMsBeforeAsync: 5000 } })
const SCRIPTS = {
  "ask-one": [{ name: "ask_question", args: { questions: [color] } }],
  "ask-two": [{ name: "ask_question", args: { questions: [color, sizes] } }],
  "ask-own": [{ name: "ask_question", args: { questions: [color] } }],
  "ask-esc": [{ name: "ask_question", args: { questions: [color] } }],
  "ask-mail": [{ name: "ask_question", args: { questions: [color] } }],
  "run-rule": [run("git tag -f trial-rule")],
  "run-push": [run("git push origin main")],
  "run-plain": [run("git status --short && echo plain > /tmp/plain.txt")],
  "run-review": [run("echo review > /tmp/review.txt")],
  "edit-plain": [{ name: "write_file", args: { Path: process.env.HOME + "/Projects/agy/shop/note.md", Content: "# Note\n" } }],
  "plan-review": [{ plan: true }],
  "plan-again": [{ plan: true }],
}
const KEY = new RegExp("\\b(" + Object.keys(SCRIPTS).join("|") + ")\\b")
let calls = 0

const next = (body) => {
  const all = JSON.stringify(body)
  const parts = (body.contents ?? []).flatMap((m, at) => (m.parts ?? []).map((p) => ({ ...p, role: m.role, at })))
  const last = parts.findLast((p) => p.role !== "model" && p.text !== undefined && KEY.test(p.text))
  if ((body.tools ?? []).length === 0) return { text: "Questions" }
  if (last === undefined) return { text: "NOTHING-TO-DO" }
  const key = last.text.match(new RegExp(KEY, "g")).at(-1)
  const first = parts.findIndex((p) => p.role !== "model" && p.text !== undefined && p.text.includes(key))
  const done = parts.slice(first).filter((p) => p.functionResponse !== undefined).length
  const step = SCRIPTS[key][done]
  if (step === undefined) return { text: "DONE-" + key }
  if (step.plan) {
    const brain = /\/[^"\s\\]*antigravity-cli\/brain\/[0-9a-f-]{36}/.exec(all)?.[0]
    return { call: { name: "write_file", args: { Path: brain + "/implementation_plan.md", Content: "# Plan\n\n1. Ask for all stock at once.\n", ArtifactMetadata: { Summary: "The plan", UserFacing: true, RequestFeedback: true } } } }
  }
  return { call: step }
}

http.createServer(async (req, res) => {
  let text = ""
  for await (const part of req) text += part
  const url = req.url ?? ""
  const body = text ? JSON.parse(text) : {}
  if (/enerateContent/.test(url)) {
    const answer = next(body)
    const responses = (body.contents ?? []).flatMap((m) => m.parts ?? []).filter((p) => p.functionResponse).map((p) => p.functionResponse)
    fs.appendFileSync("/tmp/out/model.log", JSON.stringify({ at: new Date().toISOString(), answer, response: responses.at(-1) }) + "\n")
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
