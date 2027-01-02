import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG
let n = 0

const textOf = (item) => (item.content ?? []).map((part) => part.text ?? "").join("")
const call = (name, args) => ({ type: "function_call", call_id: `call_${++n}`, name, arguments: JSON.stringify(args) })
const custom = (name, input) => ({ type: "custom_tool_call", call_id: `call_${++n}`, name, input })
const said = (text) => ({ type: "message", role: "assistant", id: `msg_${++n}`, content: [{ type: "output_text", text }] })
const thought = (text) => ({ type: "reasoning", id: `rs_${++n}`, summary: [{ type: "summary_text", text }], encrypted_content: null })

const PATCH = "*** Begin Patch\n*** Update File: stock.js\n@@\n-export const stock = 1\n+export const stock = 2\n*** Add File: notes.md\n+Counted twice.\n*** End Patch\n"

const toolsOf = (body) =>
  [...(body.tools ?? []), ...(body.input ?? []).flatMap((i) => (i.type === "additional_tools" ? i.tools : []))].flatMap((t) => [
    t.name ?? t.type,
    ...(t.tools ?? []).map((x) => x.name),
  ])

const answer = (body) => {
  const input = body.input ?? []
  const at = input.findLastIndex((item) => item.type === "message" && item.role === "user")
  const asked = at < 0 ? "" : textOf(input[at])
  const done = input.slice(at + 1).filter((item) => /_output$/.test(item.type)).length
  const names = toolsOf(body)
  const run = (cmd) =>
    names.includes("exec_command")
      ? call("exec_command", { cmd })
      : names.includes("shell_command")
        ? call("shell_command", { command: cmd })
        : names.includes("exec")
          ? custom("exec", `const r = await tools.exec_command({cmd: ${JSON.stringify(cmd)}}); text(r.output)`)
          : call("shell", { command: ["bash", "-lc", cmd] })
  const patch = () =>
    names.includes("exec") ? custom("exec", `text(await tools.apply_patch(${JSON.stringify(PATCH)}))`) : custom("apply_patch", PATCH)

  if (asked.includes("WALK_ERROR")) return { status: 400, error: { message: "the scripted model is broken", type: "invalid_request_error" } }
  if (asked.includes("WALK_LIMIT"))
    return { status: 429, error: { type: "usage_limit_reached", message: "limit", plan_type: "plus", resets_at: Math.floor(Date.now() / 1000) + 5400 } }
  if (asked.includes("WALK_TOOLS")) {
    const steps = [
      () => [thought("I look first."), run("cat stock.js; echo hello-from-codex")],
      () => [patch()],
      () => [run("ls; false")],
      () => [names.includes("exec") ? custom("exec", 'const r = await tools.view_image({path: "dot.png"}); image(r)') : call("view_image", { path: "dot.png" })],
    ]
    return { output: done < steps.length ? steps[done]() : [said("The tools are done.")] }
  }
  if (asked.includes("WALK_REFUSE"))
    return { output: done === 0 ? [run("vibest harness hook /nowhere; echo ran-anyway")] : [said(`The call answered: ${JSON.stringify(input.at(-1).output).slice(0, 300)}`)] }
  if (asked.includes("WALK_PATCH")) {
    const two = "*** Begin Patch\n*** Update File: stock.js\n@@\n-export const stock = 2\n+export const stock = 3\n*** Add File: secret.md\n+Not allowed.\n*** End Patch\n"

    return { output: done === 0 ? [custom("exec", `text(await tools.apply_patch(${JSON.stringify(two)}))`)] : [said("The patch was tried.")] }
  }
  if (asked.includes("WALK_PLAN")) return { output: [said("<proposed_plan>\n1. Count the stock twice.\n2. Write it down.\n</proposed_plan>\n")] }
  if (asked.includes("WALK_SLOW")) return { output: done === 0 ? [run("sleep 25; echo slept")] : [said("The slow one is done.")] }
  return { output: [said(`Answer to: ${asked.slice(-60)}`)] }
}

http
  .createServer((req, res) => {
    let raw = ""
    req.on("data", (chunk) => (raw += chunk))
    req.on("end", () => {
      if (req.method !== "POST") return res.writeHead(200, { "content-type": "application/json" }).end('{"data":[],"models":[]}')
      const body = JSON.parse(raw || "{}")
      const got = answer(body)
      fs.appendFileSync(LOG, `${JSON.stringify({ url: req.url, model: body.model, tools: toolsOf(body), last: (body.input ?? []).slice(-2), got })}\n`)
      if (got.status) return res.writeHead(got.status, { "content-type": "application/json" }).end(JSON.stringify({ error: got.error }))
      const id = `resp_${++n}`
      const events = [
        { type: "response.created", response: { id } },
        ...got.output.map((item, output_index) => ({ type: "response.output_item.done", output_index, item })),
        {
          type: "response.completed",
          response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } },
        },
      ]
      res.writeHead(200, { "content-type": "text/event-stream" })
      res.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""))
    })
  })
  .listen(8931, "127.0.0.1")
