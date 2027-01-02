import fs from "node:fs"

const log = (entry) =>
  fs.appendFileSync("/tmp/probe/hooks.jsonl", JSON.stringify({ t: Date.now(), ...entry }).slice(0, 1500) + "\n")

export default async ({ client, directory }, options) => {
  let session = options?.session
  log({ hook: "load", options, directory, raw: Object.keys(client), inner: typeof client._client?.post })
  setInterval(async () => {
    let order
    try {
      order = JSON.parse(fs.readFileSync("/tmp/probe/cmd", "utf8"))
      fs.unlinkSync("/tmp/probe/cmd")
    } catch {
      return
    }
    const path = { id: session }
    const result =
      order.op === "abort"
        ? await client.session.abort({ path })
        : await client.session.promptAsync({
            path,
            body: {
              parts: [
                ...(order.picture
                  ? [{ type: "file", mime: "image/png", filename: "dot.png", url: order.picture }]
                  : []),
                { type: "text", text: order.text, metadata: { vibest: { ids: [7] } } },
              ],
            },
          })
    log({ hook: "cmd", order: order.op, status: result.response?.status, error: result.error })
  }, 100)
  return {
    event: async ({ event }) => {
      if (/delta|message\.part\.updated|lsp\.|file\.|tui\./.test(event.type)) return
      log({ hook: "event", type: event.type, properties: event.properties })
      if (event.type === "question.asked")
        setTimeout(async () => {
          const result = await client._client.post({
            url: "/question/{requestID}/reply",
            path: { requestID: event.properties.id },
            body: { answers: [["Blue"]] },
            headers: { "content-type": "application/json" },
          })
          log({ hook: "reply", status: result.response?.status, error: result.error })
        }, 2000)
    },
    "chat.message": async (input, output) => {
      session ??= input.sessionID
      log({
        hook: "chat.message",
        sessionID: input.sessionID,
        parts: output.parts.map((p) => ({
          type: p.type,
          text: p.text?.slice(0, 80),
          synthetic: p.synthetic,
          metadata: p.metadata,
        })),
      })
    },
    "experimental.chat.system.transform": async (_input, output) => {
      output.system.push("VIBEST-SYSTEM")
    },
    "tool.execute.before": async (input, output) => log({ hook: "before", tool: input.tool, args: output.args }),
  }
}
