// Acts 1, 2 and 8: a day's work on 0.0.7, "vibest upgrade" in a terminal, and everything goes on.
import fs from "node:fs"
import { byTitle, brief, check, cmd, end, firstStart, heard, HOME, install, json, mainOf, offer, READY, reply, say, sessions, settled, setUpAgy, sleep, terminal, title, until } from "./lib.mjs"

const shop = HOME + "/shop"
const MAIN = process.env.MAIN ?? "claude"

title("act 1: install the published 0.0.7")
install("0.0.7")
check("it is 0.0.7", cmd("vibest --version").out.trim() === "vibest v0.0.7")

title("act 1: vibest in a Git project")
const one = terminal("main", shop)
await firstStart(one, MAIN)
if (/agy/.test(process.env.HELPERS ?? "")) await setUpAgy(shop)
await one.type("Start two helpers, one for the cart and one for the payment.")
await until("Cart and Payment are there", () => byTitle(shop, "Cart") && byTitle(shop, "Payment"))
const main = mainOf(shop).sessionId, cart = byTitle(shop, "Cart").sessionId, payment = byTitle(shop, "Payment").sessionId
const item = await until("Payment asks a question", () => json("vibest attention ls", { cwd: shop })?.data?.[0])
await settled(payment, shop)
await one.wait("the main agent answered", /Two helpers are at work/)
await sleep(3000)
one.shot("main-with-helpers")
cmd("vibest send " + cart + " -- 'Count the returns too.'", { cwd: shop })
const clock = json("vibest automation create 'New orders' --every '1 minute' --send-to " + main + " -- 'Look for new orders.'", { cwd: shop })
const environment = json("vibest environment ls", { cwd: shop }).environmentId
const ref = (sessionId) => "'" + JSON.stringify({ environmentId: environment, sessionId }) + "'"
cmd("vibest session link " + ref(cart) + " " + ref(payment), { cwd: shop })
await until("the automation ran on 0.0.7", () => (json("vibest automation get " + clock.automationId, { cwd: shop })?.runCount ?? 0) >= 1, 120000)
await sleep(4000)
const before = sessions(shop)
before.forEach((s) => say(brief(s)))
check("Cart works, Payment and the main agent rest", !before.find((s) => s.sessionId === cart).execution.outcome && before.find((s) => s.sessionId === payment).execution.outcome === "completed")
cmd("vibest attention ls", { cwd: shop })
cmd("vibest automation ls", { cwd: shop })
const runs = json("vibest automation get " + clock.automationId, { cwd: shop }).runCount
check("the returns have not arrived yet", !heard().some((h) => h.notes > 0))
one.shot("main-before-upgrade")

title("act 2: vibest upgrade in a second terminal")
offer()
const two = terminal("upgrade", shop)
await two.type("vibest upgrade")
if (await two.wait("it asks whether to restart the agents", /\[Y\/n\]/i, 180000)) {
  two.shot("upgrade-asks")
  await two.type("y")
}
await sleep(12000)
two.shot("upgrade-done")
one.shot("main-right-after")
console.log("---- all it printed\n" + two.all())
check("it is 0.0.8", cmd("vibest --version").out.trim() === "vibest v0.0.8")
cmd("vibest status | head -c 700")

title("act 2: everything goes on")
if (process.env.HOLD) { check("Grok Build was not interrupted", sessions(shop).find((s) => s.sessionId === cart)?.execution?.outcome === null); fs.writeFileSync("/tmp/walk-release", "") }
await until("Cart goes on and gets the waiting message", () => heard().some((h) => h.notes > 0 && /returns are on my list/.test(h.answer.say ?? "")), 120000)
await sleep(5000)
const asked = heard().filter((h) => h.notes > 0)
check("the waiting message arrived once", asked.every((h) => h.notes === 1), JSON.stringify(asked.map((h) => h.notes)))
heard().filter((h) => h.said.some((t) => /restarted by vibest|Count the returns/.test(t))).forEach((h) => say("Cart was asked:", JSON.stringify(h.said.slice(-3)), "and answered", JSON.stringify(h.answer)))
const shown = sessions(shop), after = sessions(shop, "--stopped")
say("vibest ls shows", shown.length, "of", after.length, "agents:", shown.map((s) => s.title).join(", "))
after.forEach((s) => say(brief(s)))
check("the same three agents", [main, cart, payment].every((id) => after.some((s) => s.sessionId === id)), after.map(brief).join("; "))
const open = json("vibest attention ls", { cwd: shop })?.data ?? []
check("the question is still open", open.some((a) => a.attentionId === item?.attentionId), JSON.stringify(open))
cmd("vibest attention resolve " + item?.attentionId + " -- 'Use the green bank.'", { cwd: shop })
await until("Payment got the answer", () => /The green bank it is/.test(reply(payment, shop)))
check("no question is open", (json("vibest attention ls", { cwd: shop })?.data ?? []).length === 0)
cmd("vibest send " + cart + " -- 'Write to " + payment + " that the cart is ready'", { cwd: shop })
await until("the link carries a message from Cart to Payment", () => /Good, Cart is ready/.test(reply(payment, shop)))
await until("the automation runs on 0.0.8", () => { const a = json("vibest automation get " + clock.automationId, { cwd: shop }); return a.runCount > runs && a.lastOutcome === "fired" && a }, 150000)
cmd("vibest automation ls", { cwd: shop })
cmd("vibest automation remove " + clock.automationId, { cwd: shop })
await settled(main, shop)
one.shot("main-later")
if (/finished: killed/.test(one.screen())) {
  say("the person goes back to the main agent with vibest --continue")
  await one.type("clear")
  await sleep(1000)
  await one.type("vibest --continue")
  await one.through([[/Move it to this terminal/, "Enter"], [/No, exit\s+Yes, I trust this folder/, "Down", "Enter"]], READY[MAIN], 60000)
  await sleep(2500)
  one.shot("main-continued")
}
await one.type("Say hello from the kitchen.")
await one.wait("the main agent answers in its terminal", /Hello from the kitchen/, 60000)
one.shot("main-answers")
cmd("vibest result " + main, { cwd: shop })
sessions(shop).forEach((s) => say(brief(s)))

title("act 8: vibest doctor after the upgrade")
cmd("vibest doctor", { cwd: shop })
end()
