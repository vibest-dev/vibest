// Acts 6 and 8: a new computer: install the packed 0.0.8 in an empty home, first start in a Git project, first answer.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { brief, check, cmd, end, firstStart, HOME, install, mainOf, READY, say, sessions, settled, setUpAgy, sleep, terminal, title } from "./lib.mjs"

const shop = HOME + "/shop"
const FIRST = process.env.FIRST ?? "claude"
const VERSION = process.env.VERSION || "0.0.8" // 0.0.7 to compare, only as far as the closed terminal
title("act 6: install " + VERSION)
check("nothing of vibest is here", !fs.existsSync(HOME + "/.vibest") && !fs.existsSync(HOME + "/.local/bin/vibest") && !fs.existsSync(HOME + "/.local/bin/hc"))
install(VERSION)
check("it is " + VERSION, cmd("vibest --version").out.trim() === "vibest v" + VERSION)
// The programs of the agents that sit in a terminal.
const inTerminals = () => execFileSync("ps", ["-axo", "pid=,tty=,args="], { encoding: "utf8" }).split("\n").map((l) => l.trim().split(/\s+/).slice(0, 5)).filter(([pid, tty, program]) => pid && !tty.startsWith("?") && program.split("/").at(-1) === FIRST)
if (FIRST === "agy") await setUpAgy(shop)
title("act 6: vibest, for the first time")
const one = terminal("first", shop)
await firstStart(one, FIRST)
await one.type("Say hello from the kitchen.")
await one.wait("the first answer", /Hello from the kitchen/)
one.shot("first-answer")
await settled(mainOf(shop).sessionId, shop)
await one.type("The Boston fern costs 12 euro. Remember it.")
await one.wait("it remembers", /Noted: the Boston fern/)
await settled(mainOf(shop).sessionId, shop)
say(brief(mainOf(shop)))
const old = inTerminals()
say("the program that runs:", old.map((p) => p.join(" ")).join("; "))
title("the terminal is closed; vibest --continue in a new one goes back to the agent")
one.close()
await sleep(3000)
const back = terminal("back", shop)
const goBack = async () => {
  await back.type("vibest --continue")
  const here = await back.through([[/Move it to this terminal/, "Enter"], [/No, exit\s+Yes, I trust this folder/, "Down", "Enter"]], READY[FIRST], 45000)
  await sleep(2500)
  back.shot("continued")
  return here
}
let here = await goBack()
if (!here) {
  title("it is refused; the person stops the agent and tries again")
  cmd("vibest stop " + mainOf(shop).sessionId, { cwd: shop })
  await back.type("clear")
  await sleep(1000)
  here = await goBack()
}
if (here) {
  await back.type("What did we talk about?")
  await back.wait("the conversation goes on there", /We talked about this: the Boston fern costs 12 euro/, 20000)
  back.shot("continued-knows")
  const now = inTerminals()
  check("the old program is gone, one runs", old.length > 0 && now.length === 1 && !old.some(([pid]) => now[0][0] === pid), "before: " + old.map((p) => p.join(" ")).join("; ") + "\n      now: " + now.map((p) => p.join(" ")).join("; "))
  await back.type("Say hello from the garden.")
  await back.wait("the agent answers in the new terminal", /Hello from the garden/, 20000)
  back.shot("continued-answers")
}
sessions(shop, "--stopped").forEach((s) => say(brief(s)))
if (VERSION === "0.0.7") { end(); process.exit() }
title("act 6: the second start, in another terminal")
const two = terminal("second", shop)
await two.type("vibest")
await two.through([[/Agent for this session/, "Enter"]], { claude: /Claude Code[\s\S]*❯/, agy: READY.agy }[FIRST] ?? /local/i, 60000)
two.shot("second-start")
if (FIRST === "grok") {
  title("the models of Grok Build, as it lists them and as vibest does")
  const names = [...(cmd("grok models").out.split("Available models:")[1] ?? "").matchAll(/^\s*[*-]\s+(\S+)/gm)].map((m) => m[1])
  const listed = cmd("vibest harness models grok", { cwd: shop }).out
  check("vibest lists each of them: " + names.join(", "), names.length > 1 && names.every((n) => listed.includes('"' + n + '"')), listed)
}
title("act 8: vibest doctor on the new computer")
cmd("vibest doctor", { cwd: shop })
cmd("vibest doctor --verbose", { cwd: shop })
title("vibest upgrade when it is the newest")
cmd("vibest upgrade", { cwd: shop })
end()
