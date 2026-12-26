import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

const run = async (h) => {
  const OUT = path.join("/tmp/out", h)
  fs.mkdirSync(OUT, { recursive: true })
  const repo = path.join(HOME, "Projects", h, "shop")
  const sh = async (argv, ms = 90000) => {
    const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { out, err, code }
  }
  const hc = async (...args) => (await sh(["hc", ...args])).out
  if (h === "agy") {
    await hc("run", "--bg", "--keep", "--name", "agy0")
    await hc("send", "agy0", "cd " + repo + " && agy")
    for (let n = 0; n < 14; n++) {
      await Bun.sleep(3500)
      const seen = await hc("read", "agy0")
      if (/\? for shortcuts/i.test(seen)) break
      await hc("keys", "agy0", /enter Toggle/i.test(seen) ? "down" : />\s+Previous/.test(seen) ? "right" : "enter")
    }
    await hc("send", "--force", "agy0", "/exit")
    await Bun.sleep(2000)
  }
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", "Show me every kind of step."], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  say(h, "opened", id, opened.code, opened.err.slice(0, 200))
  await Bun.sleep(3000)
  const t = /\bt\d+\b/.exec((await sh(["vibest", "api", "session.get", "--session-id", id])).out)?.[0]
  const row = async () => JSON.parse((await sh(["vibest", "ls", "--stopped", "--full"])).out).data.find((s) => s.sessionId === id)
  let s, calm = 0, was = ""
  for (let n = 0; n < 70; n++) {
    s = await row()
    if (s?.execution?.outcome) break
    const seen = await hc("read", t)
    calm = seen === was ? calm + 1 : 0
    was = seen
    if (calm >= 2) { fs.writeFileSync(path.join(OUT, "waits-" + String(n).padStart(2, "0") + ".txt"), seen); say(h, "waits, enter:", seen.split("\n").map((l) => l.trim()).filter((l) => /[a-z]/i.test(l)).slice(-6).map((l) => l.slice(0, 70)).join(" // ")); await hc("keys", t, "enter"); calm = 0 }
    await Bun.sleep(1500)
  }
  await Bun.sleep(2500)
  fs.writeFileSync(path.join(OUT, "screen.txt"), await hc("read", t))
  say(h, "turn", s?.execution?.outcome, JSON.stringify(s?.execution?.summary))

  const transcript = async (...more) => {
    const r = await sh(["vibest", "api", "experimental.session.transcript", "--session-id", id, ...more, "--full"])
    if (r.code === 0) return JSON.parse(r.out)
    return { error: /TranscriptPartNotFound/.exec(r.out + r.err)?.[0] ?? (r.out + r.err).trim().slice(0, 200) }
  }
  const page = await transcript("--limit", "200")
  fs.writeFileSync(path.join(OUT, "page.json"), JSON.stringify(page, null, 1))
  if (page.error) return say(h, "PAGE", page.error)
  say(h, "PAGE", JSON.stringify(page).length, "characters; says the thought:", JSON.stringify(page).includes("SECRET-THOUGHT"))
  let opens = 0
  for (const part of page.messages.flatMap((m) => m.parts)) {
    const fact = (part.providerMetadata ?? part.callProviderMetadata)?.vibest
    if (fact === undefined) { say(h, "  " + part.type, JSON.stringify(part.data ?? part.text).slice(0, 110)); continue }
    const answer = await transcript("--part", fact.ref)
    const length = JSON.stringify(answer).length
    if (!answer.error) opens += length
    const took = fact.endedAt !== undefined && fact.startedAt !== undefined ? ((fact.endedAt - fact.startedAt) / 1000).toFixed(1) + " s" : "-"
    const own = answer.error ?? (part.type === "file" ? answer.part.url.slice(0, 22) : part.type === "reasoning" ? JSON.stringify(answer.part.text).slice(0, 60) : JSON.stringify({ input: answer.part.input, output: answer.part.output, errorText: answer.part.errorText }).slice(0, 240))
    say(h, "  " + part.type, part.toolName ?? part.filename ?? "", part.state ?? "", "| title", JSON.stringify(fact.title), "| kind", fact.kind, "| took", took, "| exit", fact.exitCode, "| size", fact.size, "| page says", JSON.stringify([part.input, part.output, part.errorText]), "| part:", length, own)
  }
  say(h, "all parts opened:", opens, "characters")
  await sh(["vibest", "stop", id])
}
for (const h of process.argv.slice(2)) try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
say("END")
