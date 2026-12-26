import fs from "node:fs"
import path from "node:path"
import { Database } from "bun:sqlite"

const HOME = process.env.HOME
const OUT = "/tmp/out/agy"
fs.mkdirSync(OUT, { recursive: true })
const repo = path.join(HOME, "Projects/agy/shop")
const sh = async (argv, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const hc = async (...args) => (await sh(["hc", ...args])).out

say("hc run", (await hc("run", "--bg", "--keep", "--name", "agy0")).slice(0, 200))
await hc("send", "agy0", "cd " + repo + " && agy")
for (let n = 0; n < 14; n++) {
  await Bun.sleep(3500)
  const seen = await hc("read", "agy0")
  if (/\? for shortcuts/i.test(seen)) break
  await hc("keys", "agy0", /enter Toggle/i.test(seen) ? "down" : />\s+Previous/.test(seen) ? "right" : "enter")
}
await hc("send", "--force", "agy0", "/exit")
await Bun.sleep(2000)


const file = "/tmp/out/stops.jsonl"
const stops = () => { try { return fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)) } catch { return [] } }
const STORY = Array.from({ length: 120 }, (_, n) => "- Day " + (n + 1) + ": the fern in the garden grew a little and the lily had water.").join("\n") + "\n\nThat is the story."
const opened = await sh(["vibest", "--harness", "agy", "--runtime", "hc", "--detach", "--", "What do we sell?"], 180000)
const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
say("opened", id, opened.code, opened.err.slice(0, 300))
const row = async () => JSON.parse((await sh(["vibest", "ls", "--stopped"])).out).data.find((s) => s.sessionId === id)
const settle = async (name, count) => {
  for (let n = 0; n < 200; n++) {
    const s = await row()
    if (stops().length >= count && s?.execution?.outcome) break
    await Bun.sleep(400)
  }
  const { out } = await sh(["vibest", "result", id])
  let text = out
  try { text = JSON.parse(out).reply?.text ?? JSON.parse(out).reply ?? out } catch {}
  if (typeof text !== "string") text = JSON.stringify(text)
  say(name, "RESULT", text.length, "characters; the story has", STORY.length, "; whole:", text.includes(STORY) || text === STORY, "; cut:", /<truncated \d+ bytes>/.exec(text)?.[0] ?? "no", "; begins", JSON.stringify(text.slice(0, 80)), "ends", JSON.stringify(text.slice(-60)))
  if (name === "story") fs.writeFileSync("/tmp/out/result.json", out)
}
await settle("first", 1)
await sh(["vibest", "send", id, "--", "Tell the story of the garden."])
await settle("story", 2)
await sh(["vibest", "send", id, "--", "Then thank the warehouse."])
await settle("thanks", 3)
for (const stop of stops()) say("STOP", JSON.stringify(stop))
await sh(["vibest", "stop", id])
say("END")
