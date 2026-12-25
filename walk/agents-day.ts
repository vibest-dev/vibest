import fs from "node:fs/promises"
import path from "node:path"

import { rows, until, World } from "../e2e/src/world.ts"
import { FAKE_ANTHROPIC_KEY, piShadow } from "../e2e/src/world/shadow.ts"
import { capture } from "../e2e/src/world/user-env.ts"

// One main agent and six helpers on the scripted model. Everything an agent reads is recorded in walk-out/.
type Step = { sh: Array<string | (() => string)> } | { say: string } | { fail: string }
type Rule = { who: string; match: string; steps: Step[]; used?: boolean }
type Rec = Record<string, any>

const out = path.resolve("walk-out")
await fs.mkdir(out, { recursive: true })
const t0 = Date.now()
const now = () => Date.now() - t0
const bytes = (s: string) => new TextEncoder().encode(s).byteLength
const log: Rec[] = []
const add = (r: Rec) => {
  log.push({ t: now(), ...r })
  console.log(
    JSON.stringify({ t: now(), ...r, text: r.text === undefined ? undefined : String(r.text).slice(0, 1500) }),
  )
}

let phase = "start"
const names = new Map<string, string>()
const queues = new Map<string, Step[]>()
const running = new Map<string, { cmds: string[]; at: number }>()
const rules: Rule[] = []
const starts = new Set<string>()
const when = (who: string, match: string, ...steps: Step[]) => void rules.push({ who, match, steps })
const flat = (c: any): string =>
  typeof c === "string"
    ? c
    : Array.isArray(c)
      ? c.map((b) => b.text ?? (b.content ? flat(b.content) : "")).join("\n")
      : ""

const decide = (
  sid: string,
  users: string[],
  tools: string[],
  system: string,
  toolsText: string,
  kind: string,
): Step => {
  const text = users.join("\n")
  const mark = /WALK-([A-Z])\b/.exec(text)?.[1]
  if (!names.has(sid) && mark) names.set(sid, mark)
  const who = names.get(sid) ?? sid
  if (!starts.has(sid + kind)) {
    starts.add(sid + kind)
    add({ phase, kind: "start-text", who, harness: kind, bytes: bytes(system), toolBytes: bytes(toolsText) })
    void fs.writeFile(path.join(out, "tools-" + who + "-" + kind + ".txt"), toolsText)
    void fs.writeFile(path.join(out, "system-" + who + "-" + kind + ".txt"), system)
  }
  const ran = running.get(sid)
  running.delete(sid)
  tools.forEach((t, i) =>
    add({
      phase,
      kind: "call",
      who,
      cmd: ran?.cmds[i] ?? "?",
      ms: ran ? Date.now() - ran.at : null,
      bytes: bytes(t),
      text: t,
    }),
  )
  const queue = queues.get(sid) ?? []
  queues.set(sid, queue)
  if (text.trim()) {
    add({ phase, kind: tools.length ? "arrived-in-work" : "turn", who, bytes: bytes(text), text })
    for (const rule of rules)
      if (!rule.used && rule.who === who && text.includes(rule.match)) {
        rule.used = true
        queue.push(...rule.steps)
      }
  }
  const step = queue.shift() ?? { say: "Noted." }
  if ("sh" in step) {
    const cmds = step.sh.map((c) => (typeof c === "string" ? c : c()))
    running.set(sid, { cmds, at: Date.now() })
    return { sh: cmds }
  }
  return step
}

let n = 0
const sse = (parts: string[]) => new Response(parts.join(""), { headers: { "content-type": "text/event-stream" } })
const model = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (req) => {
    if (req.method !== "POST") return Response.json({ data: [] })
    const url = new URL(req.url).pathname
    const body = (await req.json()) as any
    const anthropic = url.endsWith("/messages")
    if (!anthropic && !url.endsWith("/completions")) return Response.json({ input_tokens: 1 })
    const messages: any[] = body.messages ?? []
    const system = anthropic
      ? flat(body.system)
      : flat(messages.find((m) => m.role === "system" || m.role === "developer")?.content)
    const sid = /Session: (ses_\w{26})/.exec(system)?.[1]
    const fresh = messages.slice(messages.findLastIndex((m) => m.role === "assistant") + 1)
    const users: string[] = []
    const tools: string[] = []
    for (const m of fresh) {
      if (m.role === "tool") tools.push(flat(m.content))
      else if (m.role === "user") {
        if (typeof m.content === "string") users.push(m.content)
        else
          for (const b of m.content)
            b.type === "tool_result" ? tools.push(flat(b.content)) : b.text && users.push(b.text)
      }
    }
    const step: Step =
      sid === undefined || (anthropic && !(body.tools ?? []).length)
        ? { say: "ok" }
        : decide(sid, users, tools, system, JSON.stringify(body.tools ?? []), anthropic ? "claude" : "pi")
    const id = ++n
    if ("fail" in step)
      return Response.json(
        { type: "error", error: { type: "invalid_request_error", message: step.fail } },
        { status: 400 },
      )
    const calls = "sh" in step ? (step.sh as string[]) : []
    if (!anthropic) {
      const chunk = (delta: object, finish: string | null) =>
        "data: " +
        JSON.stringify({
          id: "x" + id,
          object: "chat.completion.chunk",
          created: 1,
          model: "m",
          choices: [{ index: 0, delta, finish_reason: finish }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }) +
        "\n\n"
      return calls.length
        ? sse([
            chunk(
              {
                role: "assistant",
                tool_calls: calls.map((command, index) => ({
                  index,
                  id: "call_" + id + "_" + index,
                  type: "function",
                  function: { name: "bash", arguments: JSON.stringify({ command }) },
                })),
              },
              null,
            ),
            chunk({}, "tool_calls"),
            "data: [DONE]\n\n",
          ])
        : sse([chunk({ role: "assistant", content: (step as any).say }, null), chunk({}, "stop"), "data: [DONE]\n\n"])
    }
    const content: any[] = calls.length
      ? calls.map((command, i) => ({
          type: "tool_use",
          id: "toolu_" + id + "_" + i,
          name: "Bash",
          input: { command, description: "Work" },
        }))
      : [{ type: "text", text: (step as any).say }]
    const stop = calls.length ? "tool_use" : "end_turn"
    const message = {
      id: "msg_" + id,
      type: "message",
      role: "assistant",
      model: "claude-fake",
      content,
      stop_reason: stop,
      usage: { input_tokens: 1, output_tokens: 1 },
    }
    if (!body.stream) return Response.json(message)
    const ev = (type: string, o: object) => "event: " + type + "\ndata: " + JSON.stringify({ type, ...o }) + "\n\n"
    return sse([
      ev("message_start", { message: { ...message, content: [], stop_reason: null } }),
      ...content.flatMap((b, index) => [
        ev("content_block_start", {
          index,
          content_block: b.type === "text" ? { type: "text", text: "" } : { ...b, input: {} },
        }),
        ev("content_block_delta", {
          index,
          delta:
            b.type === "text"
              ? { type: "text_delta", text: b.text }
              : { type: "input_json_delta", partial_json: JSON.stringify(b.input) },
        }),
        ev("content_block_stop", { index }),
      ]),
      ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }),
      ev("message_stop", {}),
    ])
  },
})

const w = await World.create(capture(), [], "first-run")
w.ownRuntimes.add("hc")
const url = "http://127.0.0.1:" + model.port
await piShadow(w.config.pi, "first-run", { fake: { baseUrl: url + "/v1" } })
const repo = await fs.realpath(w.repository)
await fs.writeFile(
  path.join(w.config.claude, "settings.json"),
  JSON.stringify({
    env: {
      ANTHROPIC_BASE_URL: url,
      ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
      DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    disableAutoMode: "disable",
    permissions: {
      defaultMode: "default",
      disableAutoMode: "disable",
      allow: ["Bash(vibest *)", "Bash(git *)", "Bash(sleep *)", "Bash(echo *)"],
      ask: ["Bash(mkdir *)"],
    },
  }),
)
await fs.writeFile(
  path.join(w.config.claude, ".claude.json"),
  JSON.stringify({
    hasCompletedOnboarding: true,
    customApiKeyResponses: { approved: [FAKE_ANTHROPIC_KEY.slice(-20)], rejected: [] },
    projects: { [repo]: { hasTrustDialogAccepted: true } },
  }),
)

const person = async (label: string, args: string[]) => {
  const at = Date.now()
  const r = await w.run(w.repository, ["vibest", ...args], { timeoutMs: 120_000 })
  const text = r.stdout + r.stderr
  add({
    phase,
    kind: "person",
    who: "person",
    label,
    cmd: "vibest " + args.join(" "),
    ms: Date.now() - at,
    code: r.code,
    bytes: bytes(text),
    text,
  })
  return r.stdout
}
const id = (name: string) => [...names].find(([, v]) => v === name)?.[0] ?? "ses_missing_" + name
const ref = (name: string) => "'" + JSON.stringify({ environmentId: w.environmentId, sessionId: id(name) }) + "'"
const open = (name: string) =>
  rows<any>(w, "SELECT 1 FROM execution WHERE session_id = ? AND outcome IS NULL AND ended_at IS NULL", id(name)).length
const waiting = (name: string) =>
  rows<any>(w, "SELECT 1 FROM inbox WHERE recipient_session_id = ? AND status IN ('pending','delivering')", id(name))
    .length
const quiet = async (name: string, ms = 90_000) => {
  let calm = 0
  await until(
    name + " quiet",
    () => (calm = open(name) + waiting(name) + (queues.get(id(name))?.length ?? 0) === 0 ? calm + 1 : 0) > 8,
    ms,
  )
}
const seen = (who: string, part: string, ms = 90_000) =>
  until(
    who + " reads " + part,
    () => log.some((r) => r.who === who && r.kind !== "person" && String(r.text ?? "").includes(part)),
    ms,
  )
const main = async (label: string, ...steps: Step[]) => {
  when("M", "GO " + label, ...steps)
  await w.run(w.repository, ["vibest", "send", id("M"), "--", "GO " + label], { timeoutMs: 60_000 })
  await seen("M", "GO " + label)
  await quiet("M")
}
const faults: string[] = []
const part = async (label: string, fn: () => Promise<void>) => {
  phase = label
  console.log("==== " + label)
  try {
    await fn()
  } catch (e) {
    faults.push(label + ": " + String(e).slice(0, 600))
    add({ phase, kind: "fault", who: "walk", text: String(e).slice(0, 1500) })
  }
}
const inbox = () =>
  rows<any>(
    w,
    "SELECT recipient_session_id AS recipient, id, sender_type, sender_session_id AS sender, status, delivery, enqueued_at, recipient_execution_id AS execution, length(text) AS chars, substr(text,1,300) AS head FROM inbox ORDER BY enqueued_at",
  )

const report = (name: string, what: string) =>
  what +
  " Tests pass.\n\nChanged: src/" +
  name +
  ".js, the function that the issue names, and its test.\nVerified with node --test: 4 passed, 0 failed.\nBranch feat/" +
  name +
  ", pushed.\n\n## Remember\n\n- The shop keeps prices in cents."
const send =
  (to: string, text: string, flags = "") =>
  () =>
    "vibest send " + flags + id(to) + " -- '" + text + "'"
const commit = (name: string) =>
  "git switch -c feat/" +
  name +
  " && mkdir -p src && echo 'export const " +
  name +
  " = 1' > src/" +
  name +
  ".js && git add src/" +
  name +
  ".js && git commit -qm 'feat: " +
  name +
  "' && git push -q -u origin feat/" +
  name

try {
  await part("0 start", async () => {
    await person("runtime", ["config", "set", "defaultVibestRuntime", "hc"])
    when(
      "M",
      "WALK-M",
      { sh: ["vibest skill get delegate"] },
      { sh: ["vibest skill get core", "vibest skill get swarm", "vibest skill get attention"] },
      { sh: ["vibest --help", "vibest run --help", "vibest ls --help"] },
      { say: "Ready." },
    )
    await person("open the main agent", [
      "--detach",
      "--harness",
      "pi",
      "--agent",
      "coordinator",
      "--",
      "WALK-M: ship the checkout",
    ])
    await seen("M", "WALK-M")
    await quiet("M")
  })

  await part("1 hand out", async () => {
    when(
      "A",
      "WALK-A",
      { sh: ["vibest issue get 1"] },
      { sh: [send("M", "QUESTION from cart: keep prices in cents or in euros?")] },
      { say: "Waiting for the answer." },
    )
    when("B", "WALK-B", { say: "Waiting for the ids." })
    when("C", "WALK-C", { say: "Waiting for the ids." })
    when(
      "D",
      "WALK-D",
      { sh: ["mkdir made-by-d"] },
      { sh: [send("M", report("migration", "Checked the migration."))] },
      { say: "Done." },
    )
    when("E", "WALK-E", { sh: ["git status --short"] }, { fail: "usage limit reached for this account" })
    when("F", "WALK-F", { sh: ["sleep 25"] }, { sh: ["sleep 25"] }, { sh: ["sleep 20"] }, { say: "Docs drafted." })
    const task = (l: string, title: string, harness: string, words: string) =>
      "vibest run --harness " +
      harness +
      " --issue 1 --title '" +
      title +
      "' -- 'WALK-" +
      l +
      ": " +
      words +
      " Commit on a branch, push, and send me the branch and hash.'"
    await main(
      "issue",
      { sh: ["vibest issue create 'Ship the checkout' --status in_progress"] },
      {
        sh: [
          task("A", "Write the cart", "pi", "Write src/cart.js."),
          task(
            "B",
            "Write the prices",
            "pi",
            "Write src/price.js. A message will give you the id of the agent that writes the checkout.",
          ),
          task(
            "C",
            "Write the checkout",
            "claude",
            "Write src/checkout.js. A message will give you the id of the agent that writes the prices.",
          ),
          task("D", "Check the migration", "claude", "Check the migration."),
          task("E", "Write the receipts", "pi", "Write src/receipt.js."),
          task("F", "Write the docs", "pi", "Write docs/checkout.md in English."),
        ],
      },
      { say: "Six agents work." },
    )
    for (const l of "ABCDEF") await seen(l, "WALK-" + l)
  })

  await part("2 steer", async () => {
    await main(
      "correct",
      { sh: [send("F", "Correction: write the docs in German.", "--steer ")] },
      { say: "Corrected." },
    )
    await seen("F", "in German")
  })

  await part("3 look", async () => {
    await until(
      "E failed",
      () => rows<any>(w, "SELECT 1 FROM execution WHERE session_id = ? AND outcome = 'failed'", id("E")).length > 0,
      60_000,
    )
    await Bun.sleep(4000)
    await quiet("M")
    await main(
      "look",
      { sh: ["vibest ls", "vibest issue get 1", "vibest issue ls", "vibest attention ls"] },
      {
        sh: [
          () => "vibest result " + id("D"),
          () => "vibest read " + id("D"),
          () => "vibest result " + id("E"),
          () => "vibest result " + id("F"),
          "vibest api session.status",
          () => "vibest api experimental.session.requestList --session-id " + id("D"),
        ],
      },
      { say: "Looked." },
    )
    await person("ls", ["ls"])
    await person("issue", ["issue", "get", "1"])
    await person("attention", ["attention", "ls"])
    await person("status", ["api", "session.status"])
    await person("requests", ["api", "experimental.session.requestList", "--session-id", id("D")])
  })

  await part("4 answer the question back", async () => {
    when(
      "A",
      "ANSWER: cents",
      { sh: [commit("cart")] },
      { sh: ["git rev-parse --short HEAD"] },
      { say: "Cart is ready to report." },
    )
    await main("answer", { sh: [send("A", "ANSWER: cents. Hold your report until I say so.")] }, { say: "Answered." })
    await quiet("A")
  })

  await part("5 permission", async () => {
    const list = JSON.parse(
      await person("requests", ["api", "experimental.session.requestList", "--session-id", id("D")]),
    )
    const request = list.data[0].requestId
    await main(
      "allow",
      {
        sh: [
          () =>
            "vibest api experimental.session.requestReply --session-id " +
            id("D") +
            " --request-id " +
            request +
            ' --data \'{"type":"option","optionId":"allow"}\'',
        ],
      },
      { say: "Tried." },
    )
    await person("allow", [
      "api",
      "experimental.session.requestReply",
      "--session-id",
      id("D"),
      "--request-id",
      request,
      "--data",
      '{"type":"option","optionId":"allow"}',
    ])
    await seen("M", "Checked the migration")
    await quiet("D")
    await quiet("M")
  })

  await part("6 two talk", async () => {
    when("B", "TRY FIRST", { sh: [send("C", "Which field holds the price?")] }, { say: "Refused." })
    await main("unlinked", { sh: [send("B", "TRY FIRST: ask the checkout agent.")] }, { say: "Sent." })
    await quiet("B")
    when("B", "TEAM", { sh: [send("C", "FIELD? Which field holds the price?")] }, { say: "Asked." })
    when("C", "TEAM", { sh: ["sleep 5"] }, { say: "Ready." })
    when("C", "FIELD?", { sh: [send("B", "FIELD: amountCents")] }, { say: "Told." })
    when("B", "FIELD: amountCents", { sh: [commit("price")] }, { say: "Prices ready to report." })
    await main(
      "link",
      { sh: [() => "vibest session link " + ref("B") + " " + ref("C")] },
      {
        sh: [
          () => "vibest send --steer " + id("B") + " -- 'TEAM: " + id("C") + " writes the checkout. You are linked.'",
          () => "vibest send --steer " + id("C") + " -- 'TEAM: " + id("B") + " writes the prices. You are linked.'",
        ],
      },
      { say: "Linked." },
    )
    await seen("B", "FIELD: amountCents")
    await quiet("B")
    await quiet("C")
  })

  await part("7 hand to another program", async () => {
    when("E", "GO ON", { sh: ["git status --short"] }, { say: "Receipts ready to report." })
    await main(
      "handoff",
      { sh: [() => "vibest handoff " + id("E") + " --harness claude"] },
      { sh: [send("E", "GO ON with the receipts.")] },
      { sh: [() => "vibest result " + id("E")] },
      { say: "Moved." },
    )
    await seen("E", "GO ON")
    await quiet("E")
  })

  await part("8 ask the person", async () => {
    when(
      "F",
      "ASK THE PERSON",
      { sh: ["vibest attention open 'Publish the docs now, or after the release?' --issue 1"] },
      { say: "Asked the user." },
    )
    await quiet("F", 120_000)
    await main("ask", { sh: [send("F", "ASK THE PERSON when to publish.")] }, { say: "Sent." })
    await seen("F", "att_")
    await quiet("F")
    await main("look again", { sh: ["vibest ls", "vibest attention ls"] }, { say: "Looked." })
    await person("attention", ["attention", "ls"])
    await person("ls", ["ls"])
    const item = rows<any>(w, "SELECT id FROM attention WHERE resolved_at IS NULL")[0]?.id
    when("F", "After the release", { say: "Will publish after the release." })
    await person("answer", ["attention", "resolve", item, "--", "After the release."])
    await seen("F", "After the release")
    await quiet("F")
  })

  await part("9 results close together", async () => {
    const texts: Record<string, string> = {
      A: "Wrote the cart.",
      B: "Wrote the prices.",
      C: "Wrote the checkout.",
      E: "Wrote the receipts.",
      F: "Wrote the docs.",
    }
    for (const [l, t] of Object.entries(texts))
      when(l, "REPORT NOW", { sh: [send("M", report(l.toLowerCase() + "-part", t))] }, { say: "Reported." })
    when(
      "M",
      "GO collect",
      {
        sh: [
          () =>
            Object.keys(texts)
              .map((l) => "vibest send " + id(l) + " -- 'REPORT NOW'")
              .join("; "),
        ],
      },
      { sh: ["sleep 25"] },
      { say: "Waiting for the reports." },
    )
    when(
      "M",
      "queued messages were written to",
      {
        sh: [
          () =>
            "cat " +
            /written to (\S+)/.exec(
              log.findLast((r) => r.who === "M" && String(r.text).includes("written to "))!.text,
            )![1],
        ],
      },
      { say: "Read them." },
    )
    await w.run(w.repository, ["vibest", "send", id("M"), "--", "GO collect"])
    for (const l of Object.keys(texts)) await quiet(l)
    await seen("M", "Wrote the docs.")
    await quiet("M")
    await main(
      "check",
      {
        sh: [
          () => "vibest result " + id("A"),
          "vibest issue get 1",
          "git fetch -q; git diff --stat main...origin/feat/cart",
        ],
      },
      { say: "Checked." },
    )
  })

  await part("9b mistakes and memory", async () => {
    await main(
      "mistakes",
      {
        sh: [
          "vibest issue get I-1",
          "vibest result ses_d5",
          "vibest send ses_0000000000ffeAAAAAAAAAAAAAA -- 'hello'",
          "vibest ls --json",
          "vibest issue show 1",
          () => "vibest archive " + id("A") + " " + id("B"),
        ],
      },
      {
        sh: [
          () => "vibest result " + id("A"),
          () => "vibest api experimental.session.log --session-id " + id("A"),
          () => "vibest api experimental.session.transcript --session-id " + id("A"),
          "vibest api --search 'messages of a session'",
        ],
      },
      { say: "Looked." },
    )
  })

  await part("9c a helper dies", async () => {
    const pid = rows<any>(w, "SELECT pid FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1", id("B"))[0].pid
    when("B", "DIE NOW", { sh: ["sleep 20"] }, { say: "Survived." })
    await main("die", { sh: [send("B", "DIE NOW")] }, { say: "Sent." })
    await seen("B", "DIE NOW")
    await Bun.sleep(1500)
    process.kill(pid, "SIGKILL")
    await seen("M", "exited", 60_000)
    await quiet("M")
    when("B", "COME BACK", { say: "Back." })
    await main("come back", { sh: ["vibest ls", send("B", "COME BACK")] }, { say: "Sent." })
    await seen("B", "COME BACK")
    await quiet("B")
  })

  await part("9d only vibestd restarts", async () => {
    when("F", "WORK ON", { sh: ["sleep 20"] }, { sh: [send("M", "Worked through the restart.")] }, { say: "Done." })
    await main("work on", { sh: [send("F", "WORK ON the docs.")] }, { say: "Sent." })
    await seen("F", "WORK ON")
    await main(
      "archive too early",
      { sh: [() => "vibest send " + id("F") + " -- 'LATER ONE' && vibest archive " + id("F")] },
      { say: "Refused." },
    )
    when(
      "M",
      "GO while down",
      { sh: ["sleep 6; vibest ls", send("A", "SENT WHILE DOWN")] },
      { sh: ["vibest ls"] },
      { say: "Looked." },
    )
    await w.run(w.repository, ["vibest", "send", id("M"), "--", "GO while down"])
    await seen("M", "GO while down")
    await Bun.sleep(1500)
    await person("stop", ["server", "stop"])
    await seen("A", "SENT WHILE DOWN")
    await seen("M", "Worked through the restart.")
    await seen("F", "LATER ONE")
    await quiet("F")
    await quiet("M")
    await person("ls", ["ls"])
  })

  await part("10 restart in the middle", async () => {
    when("F", "MORE DOCS", { sh: ["sleep 30"] }, { sh: [send("M", "Docs extended.")] }, { say: "Done." })
    when("C", "MORE CHECKOUT", { sh: ["sleep 30"] }, { sh: [send("M", "Checkout extended.")] }, { say: "Done." })
    await main(
      "more",
      { sh: [send("F", "MORE DOCS please."), send("C", "MORE CHECKOUT please.")] },
      { say: "Two work." },
    )
    await seen("F", "MORE DOCS")
    await seen("C", "MORE CHECKOUT")
    await main("queue", { sh: [send("F", "LATER: add a picture.")] }, { say: "Queued." })
    await person("ls before", ["ls"])
    await person("restart", ["server", "restart", "--yes"])
    await person("ls after", ["ls"])
    await person("status after", ["api", "session.status"])
    await main("after restart", { sh: ["vibest ls", "vibest issue get 1", "vibest status"] }, { say: "Looked." })
    await seen("M", "Docs extended.", 120_000).catch((e) => add({ phase, kind: "fault", who: "walk", text: String(e) }))
    await seen("M", "Checkout extended.", 60_000).catch((e) =>
      add({ phase, kind: "fault", who: "walk", text: String(e) }),
    )
    await seen("F", "LATER", 60_000)
    await quiet("F")
    await quiet("M")
    await main("wake A", { sh: [send("A", "Still there?")] }, { say: "Asked." })
    await seen("A", "Still there?")
    await quiet("A")
    await main("ls at the end", { sh: ["vibest ls"] }, { say: "Looked." })
  })

  await part("11 put away", async () => {
    await main(
      "archive",
      { sh: [..."ABCDEF"].map((l) => () => "vibest archive " + id(l)) },
      { sh: ["vibest issue update 1 --status done", "vibest ls", "vibest issue get 1", "vibest ls --stopped"] },
      { say: "All put away." },
    )
    await person("ls", ["ls"])
  })
} finally {
  await fs.writeFile(
    path.join(out, "calls.json"),
    JSON.stringify({ names: Object.fromEntries(names), faults, log }, null, 1),
  )
  try {
    await fs.writeFile(path.join(out, "inbox.json"), JSON.stringify(inbox(), null, 1))
    await fs.writeFile(
      path.join(out, "executions.json"),
      JSON.stringify(rows<any>(w, "SELECT * FROM execution"), null, 1),
    )
  } catch (e) {
    console.log(String(e))
  }
  await fs.writeFile(
    path.join(out, "summary.tsv"),
    log
      .map((r) =>
        [
          r.t,
          r.phase,
          r.kind,
          r.who,
          r.bytes ?? "",
          r.ms ?? "",
          String(r.cmd ?? r.text ?? "")
            .replace(/\s+/g, " ")
            .slice(0, 160),
        ].join("\t"),
      )
      .join("\n") + "\n",
  )
  await w.close().catch((e) => console.log("close: " + e))
  model.stop(true)
}
console.log("FAULTS", faults)
process.exit(0)
