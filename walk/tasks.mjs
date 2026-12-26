import fs from "node:fs"
import path from "node:path"

const repo = path.join(process.env.HOME, "Projects", "claude", "shop")
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const sh = async (argv, ms = 120000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
for (const model of ["claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2", "claude-opus-4-8", "claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5"]) {
  const opened = await sh(["vibest", "--harness", "claude", "--model", model, "--runtime", "hc", "--detach", "--", "What do we sell?"])
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  let row
  for (let n = 0; n < 100 && !row?.execution?.outcome; n++) { row = JSON.parse((await sh(["vibest", "ls", "--stopped"])).out).data.find((s) => s.sessionId === id); await Bun.sleep(300) }
  say(model, "opened", id, opened.code, opened.code === 0 ? "" : opened.err.slice(0, 200), row?.execution?.outcome)
  if (id) await sh(["vibest", "archive", id, "--yes"])
}
for (const f of fs.readdirSync("/tmp/out").filter((n) => /^request-/.test(n))) {
  const text = fs.readFileSync("/tmp/out/" + f, "utf8")
  const body = JSON.parse(text)
  const names = (body.tools ?? []).map((t) => t.name)
  say("TOOLS", f, body.model, names.length, "tools; to-do tools:", names.filter((n) => /^(Task(Create|Update|List|Get)|TodoWrite)$/.test(n)).join(" ") || "none", "| named in the text:", ["TaskCreate", "TaskUpdate", "TodoWrite"].filter((n) => text.includes(n)).join(" ") || "none")
}
say("END")
