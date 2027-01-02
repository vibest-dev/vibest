import fs from "fs"

const logFile = "/tmp/kilo-walk/hooks.jsonl"
const modeFile = "/tmp/kilo-walk/hook-mode"
const cmdFile = "/tmp/kilo-walk/cmd"
const picture = "file:///tmp/kilo-walk/dot.png"

let n = 0
let sessionID = ""

function clip(value, limit = 400) {
  const text = typeof value === "string" ? value : JSON.stringify(value)
  if (text == null) return ""
  return text.length > limit ? text.slice(0, limit) + "…" : text
}

function log(obj) {
  n += 1
  fs.appendFileSync(logFile, JSON.stringify({ n, t: Date.now(), ...obj }) + "\n")
}

function mode() {
  try {
    return fs.readFileSync(modeFile, "utf8").trim()
  } catch {
    return "ok"
  }
}

function namesOf(obj, prefix, depth, seen, names) {
  if (!obj || typeof obj !== "object" || seen.has(obj) || depth > 3) return
  seen.add(obj)
  const proto = Object.getPrototypeOf(obj)
  if (!proto) return
  for (const key of Object.getOwnPropertyNames(proto)) {
    if (key === "constructor") continue
    let value
    try {
      value = obj[key]
    } catch (error) {
      names.push(prefix + key + " ! " + (error.message || error))
      continue
    }
    if (typeof value === "function") names.push(prefix + key)
    else if (value && typeof value === "object") namesOf(value, prefix + key + ".", depth + 1, seen, names)
  }
}

function noteSession(event) {
  const props = event?.properties || {}
  const id = props.sessionID || props.info?.id
  if (typeof id === "string" && id) sessionID = id
}

async function listen(client) {
  const events = await client.event.subscribe()
  log({ hook: "subscribed", stream: Boolean(events && events.stream) })
  for await (const event of events.stream) {
    noteSession(event)
    const type = event?.type || ""
    if (type.includes("delta")) continue
    const part = event?.properties?.part
    if (type === "message.part.updated" && part?.type === "text" && !part.time?.end) continue
    log({
      src: "sse",
      type,
      reason: event?.properties?.reason,
      part: part?.type,
      status: part?.state?.status,
      text: clip(part?.text || event?.properties?.error?.data?.message || event?.properties?.error?.message || "", 160),
    })
  }
}

async function ensureSession(client) {
  if (sessionID) return sessionID
  const listed = await client.session.list()
  const rows = listed?.data || listed
  if (Array.isArray(rows) && rows[0]?.id) sessionID = rows[0].id
  return sessionID
}

async function runCmd(client, cmd) {
  if (cmd === "send") {
    const id = await ensureSession(client)
    const result = await client.session.promptAsync({
      sessionID: id,
      model: { providerID: "fake", modelID: "m" },
      parts: [{ type: "text", text: "plugin-sent" }],
    })
    log({ hook: "cmd-done", cmd, sessionID: id, result: clip(result) })
    return
  }
  if (cmd === "abort") {
    const id = await ensureSession(client)
    const result = await client.session.abort({ sessionID: id })
    log({ hook: "cmd-done", cmd, sessionID: id, result: clip(result) })
    return
  }
  if (cmd === "file") {
    const id = await ensureSession(client)
    const result = await client.session.promptAsync({
      sessionID: id,
      model: { providerID: "fake", modelID: "m" },
      parts: [
        { type: "file", mime: "image/png", filename: "dot.png", url: picture },
        { type: "text", text: "MODE-REPLY picture" },
      ],
    })
    log({ hook: "cmd-done", cmd, sessionID: id, result: clip(result) })
    return
  }
  if (cmd === "v2create") {
    const result = await client.v2.session.create({ id: "ses_chosen_by_us" })
    log({ hook: "cmd-done", cmd, result: clip(result) })
    return
  }
  if (cmd === "v2prompt") {
    const id = await ensureSession(client)
    const result = await client.v2.session.prompt({
      sessionID: id,
      prompt: { text: "v2-sent" },
    })
    log({ hook: "cmd-done", cmd, sessionID: id, result: clip(result) })
    return
  }
  if (cmd === "v2interrupt") {
    const id = await ensureSession(client)
    const result = await client.v2.session.interrupt({ sessionID: id })
    log({ hook: "cmd-done", cmd, sessionID: id, result: clip(result) })
    return
  }
  log({ hook: "cmd-done", cmd, error: "unknown" })
}

function watch(client) {
  setInterval(() => {
    let cmd = ""
    try {
      cmd = fs.readFileSync(cmdFile, "utf8").trim()
    } catch {
      return
    }
    if (!cmd) return
    fs.writeFileSync(cmdFile, "")
    runCmd(client, cmd).catch((error) => log({ hook: "cmd-done", cmd, error: clip(error?.message || error) }))
  }, 200)
}

function tap(name) {
  return async () => {
    log({ hook: name })
  }
}

export default async function plugin(input) {
  const names = []
  try {
    namesOf(input.client, "", 0, new Set(), names)
  } catch (error) {
    log({ hook: "client-methods", error: clip(error?.message || error) })
  }
  const probed = {}
  for (const path of [
    ["session", "list"],
    ["session", "create"],
    ["session", "prompt"],
    ["session", "promptAsync"],
    ["session", "abort"],
    ["session", "status"],
    ["event", "subscribe"],
    ["tui", "submitPrompt"],
    ["tui", "appendPrompt"],
    ["tui", "clearPrompt"],
    ["permission", "reply"],
    ["v2", "session"],
  ]) {
    let cur = input.client
    try {
      for (const key of path) cur = cur?.[key]
      probed[path.join(".")] = typeof cur
    } catch (error) {
      probed[path.join(".")] = "throw:" + (error?.message || error)
    }
  }
  let sessionMethods = []
  try {
    sessionMethods = Object.getOwnPropertyNames(Object.getPrototypeOf(input.client.session)).filter(
      (key) => key !== "constructor",
    )
  } catch (error) {
    sessionMethods = ["throw:" + (error?.message || error)]
  }
  log({
    hook: "load",
    serverUrl: String(input.serverUrl),
    directory: input.directory,
    methods: names,
    probed,
    sessionMethods,
  })
  listen(input.client).catch((error) => log({ hook: "listen-error", error: clip(error?.message || error) }))
  watch(input.client)
  return {
    event: async (hookInput) => {
      const event = hookInput?.event
      noteSession(event)
      const type = event?.type || ""
      if (!type || type.includes("delta")) return
      const part = event?.properties?.part
      if (type === "message.part.updated" && part?.type === "text" && !part.time?.end) return
      log({ hook: "event", type, reason: event?.properties?.reason, part: part?.type })
    },
    config: async (config) => {
      log({ hook: "config", keys: config && typeof config === "object" ? Object.keys(config) : typeof config })
    },
    "chat.message": async (hookInput, output) => {
      log({
        hook: "chat.message",
        sessionID: hookInput?.sessionID,
        model: hookInput?.model,
        parts: (output?.parts || []).map((part) => part?.type),
      })
    },
    "chat.params": async (hookInput) => {
      log({ hook: "chat.params", model: hookInput?.model?.id || hookInput?.model?.modelID })
    },
    "chat.headers": async (_hookInput, output) => {
      log({ hook: "chat.headers", keys: output?.headers ? Object.keys(output.headers) : [] })
    },
    "permission.ask": async (hookInput, output) => {
      const current = mode()
      log({
        hook: "permission.ask",
        mode: current,
        before: output?.status,
        permission: hookInput?.permission,
      })
      if (current === "deny" && output) output.status = "deny"
    },
    "command.execute.before": tap("command.execute.before"),
    "tool.execute.before": async (hookInput, output) => {
      const current = mode()
      log({
        hook: "tool.execute.before",
        mode: current,
        tool: hookInput?.tool,
        sessionID: hookInput?.sessionID,
        callID: hookInput?.callID,
        argKeys: output?.args && typeof output.args === "object" ? Object.keys(output.args) : typeof output?.args,
      })
      if (current === "throw") throw new Error("hook refused the tool")
    },
    "shell.env": async (hookInput, output) => {
      log({
        hook: "shell.env",
        cwd: hookInput?.cwd,
        keys: output?.env ? Object.keys(output.env) : [],
      })
    },
    "tool.execute.after": async (hookInput, output) => {
      log({
        hook: "tool.execute.after",
        tool: hookInput?.tool,
        title: clip(output?.title, 80),
        output: clip(output?.output, 120),
      })
    },
    "experimental.chat.messages.transform": tap("experimental.chat.messages.transform"),
    "experimental.chat.system.transform": tap("experimental.chat.system.transform"),
    "experimental.provider.small_model": tap("experimental.provider.small_model"),
    "experimental.session.compacting": tap("experimental.session.compacting"),
    "experimental.compaction.autocontinue": tap("experimental.compaction.autocontinue"),
    "experimental.text.complete": async (_hookInput, output) => {
      log({ hook: "experimental.text.complete", text: clip(output?.text, 80) })
    },
    "tool.definition": async (hookInput) => {
      log({ hook: "tool.definition", tool: hookInput?.toolID })
    },
  }
}
