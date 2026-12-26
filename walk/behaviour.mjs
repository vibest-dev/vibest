// Act 5: what is new in 0.0.8.
import fs from "node:fs"
import { byTitle, brief, check, cmd, end, firstStart, heard, helper, HOME, install, json, mainOf, READY, reply, say, sessions, settled, setUpAgy, sleep, terminal, title, until } from "./lib.mjs"

const shop = HOME + "/shop"
title("0.0.8 on a new computer, a main agent on Pi")
install("0.0.8")
const one = terminal("main", shop)
await firstStart(one, "pi")
await one.type("The Boston fern costs 12 euro. Remember it.")
await one.wait("Pi answers", /Noted: the Boston fern/)
await one.type("My gardener is called Ines.")
await one.wait("Pi answers", /Noted: Ines/)
const main = mainOf(shop).sessionId
await settled(main, shop)

title("act 5: five messages of a helper wait for the main agent")
const notes = (await helper(one, shop, "pi", "Notes", "Say hello from the shed.")).sessionId
await settled(main, shop); await sleep(2000)
await one.type("Water the garden for a while.")
await until("the main agent works", () => mainOf(shop).execution?.outcome === null)
cmd("vibest send " + notes + " -- 'Send five notes to " + main + "'", { cwd: shop })
await until("the notes are sent", () => /Five notes are sent/.test(reply(notes, shop)))
one.shot("notes-wait")
check("none has arrived while the agent works", !heard().some((h) => /^I read/.test(h.answer.say ?? "")))
await until("all five are read", () => heard().filter((h) => /^I read/.test(h.answer.say ?? "")).flatMap((h) => h.answer.say.match(/one|two|three|four|five/g)).length >= 5, 120000)
await settled(main, shop)
await sleep(2000)
const read = heard().filter((h) => /^I read/.test(h.answer.say ?? "")).map((h) => h.answer.say)
say("turns:", JSON.stringify(read))
check("three, then two, oldest first", JSON.stringify(read) === JSON.stringify(["I read: one, two, three.", "I read: four, five."]), JSON.stringify(read))
one.shot("notes-read")

title("act 5: vibest session link")
const left = (await helper(one, shop, "pi", "Left", "Say hello from the left bed.")).sessionId
const right = (await helper(one, shop, "opencode", "Right", "Say hello from the right bed.")).sessionId
cmd("vibest send " + left + " -- 'Write to " + right + " that the cart is ready'", { cwd: shop })
await settled(left, shop); await sleep(4000)
const said = (what) => heard().filter((h) => what.test(h.answer.say ?? ""))
check("without a link the message does not arrive", said(/Good, Cart is ready/).length === 0)
cmd("vibest session link " + left + " " + right, { cwd: shop })
cmd("vibest send " + left + " -- 'Write to " + right + " that the cart is ready'", { cwd: shop })
await until("with the link it arrives", () => said(/Good, Cart is ready/).length === 1)
const environment = json("vibest environment ls", { cwd: shop }).environmentId
const old = cmd("vibest session link '" + JSON.stringify({ environmentId: environment, sessionId: left }) + "' '" + JSON.stringify({ environmentId: environment, sessionId: right }) + "'", { cwd: shop })
check("the old form is refused and says what to write", old.code !== 0 && /full session id/.test(old.out), old.out)
cmd("vibest session unlink " + left + " " + right, { cwd: shop })

title("act 5: one of two agents that run may write to the other from now on")
const told = (to) => heard().filter((h) => h.said.some((t) => t.includes("You can now message: " + to)))
await sleep(3000)
cmd("vibest session link " + right + " --to " + notes, { cwd: shop })
await sleep(8000)
say("told without another message:", told(notes).length > 0)
cmd("vibest send " + right + " -- 'Write to " + notes + " that the cart is ready'", { cwd: shop })
await until("Right is told that it may write to Notes", () => told(notes).length > 0, 30000)
await until("and Notes gets its message", () => said(/Good, Cart is ready/).length >= 2, 30000)
check("Notes, that may not write to Right, is told nothing", told(right).every((h) => !JSON.stringify(h.said).includes("Say hello from the shed")))
cmd("vibest read " + right + " | tail -40", { cwd: shop })

title("act 5: vibest archive with two ids")
const two = cmd("vibest archive " + left + " " + right, { cwd: shop })
check("both are archived", two.code === 0 && !sessions(shop).some((s) => [left, right].includes(s.sessionId)), sessions(shop).map(brief).join("; "))
sessions(shop, "--stopped").forEach((s) => say(brief(s)))

title("act 5: an idle Antigravity agent with a clean worktree is archived")
await setUpAgy(shop)
const pond = await helper(one, shop, "agy", "Pond", "Say hello from the pond.")
if (pond) {
  await sleep(3000)
  cmd("vibest read " + pond.sessionId + " | tail -25", { cwd: shop })
  cmd("git -C " + pond.directory + " status --short; git -C " + shop + " worktree list", { cwd: shop })
  const gone = cmd("vibest archive " + pond.sessionId, { cwd: shop })
  check("its worktree is removed", /"worktree":"removed"/.test(gone.out), gone.out)
  cmd("ls -d " + pond.directory + "; git -C " + shop + " worktree list", { cwd: shop })
}

title("act 5: an agent whose worktree holds work that is not in Git is archived")
const shed = await helper(one, shop, "pi", "Shed", "Say hello from the potting bench.")
if (shed) {
  fs.appendFileSync(shed.directory + "/README.md", "Open on Sundays too.\n")
  fs.writeFileSync(shed.directory + "/plan.md", "Paint the shed green.\n")
  fs.writeFileSync(shed.directory + "/orders.log", "not for Git\n")
  cmd("git -C " + shed.directory + " status --short --ignored", { cwd: shop })
  const ref = "refs/vibest/" + shed.sessionId, gone = cmd("vibest archive " + shed.sessionId, { cwd: shop })
  check("the answer names " + ref, gone.out.includes(ref) && /"worktree":"removed"/.test(gone.out), gone.out)
  check("the folder is gone", !fs.existsSync(shed.directory))
  cmd("git worktree add ~/shed " + ref + " && cd ~/shed && git status --short && tail -1 README.md && cat plan.md && ls -A", { cwd: shop })
  const back = (name) => { try { return fs.readFileSync(HOME + "/shed/" + name, "utf8") } catch { return "" } }
  check("the changed and the new file are back, the ignored one is not", /Open on Sundays/.test(back("README.md")) && /Paint the shed/.test(back("plan.md")) && back("orders.log") === "")
}

title("act 5: vibest handoff of the main agent, then vibest --resume as it says")
const refused = cmd("vibest handoff " + main + " --harness grok", { cwd: shop })
say("vibest handoff takes the main agent:", refused.code === 0 ? "yes" : "no, it names the command for it")
const other = terminal("second", shop)
const goOn = async (window, program) => {
  await window.type("clear")
  await sleep(1000)
  await window.type("vibest --resume " + main + " --harness " + program)
  await window.through([[/Move it to this terminal/, "Enter"]], READY[program], 60000)
  await until("the main agent is on " + program, () => mainOf(shop)?.harness === program, 30000)
  await sleep(6000)
  window.shot("on-" + program)
  if (/What's new/.test(window.screen())) { window.key("Escape"); await sleep(1000) }
  await window.type("What did we talk about?")
  await window.wait(program + " knows what was said before", /We talked about this: the Boston fern costs 12 euro, and Ines/, 40000)
  window.shot(program + "-knows")
  await settled(main, shop)
}
await goOn(other, "opencode")
one.shot("the-first-terminal")
title("the main agent goes from OpenCode to Grok Build, back in the first terminal")
await goOn(one, "grok")
cmd("vibest result " + main, { cwd: shop })
title("and away from Grok Build again")
await other.type("clear")
await sleep(1000)
await other.type("vibest --resume " + main + " --harness pi")
if (await other.wait("it asks", /Move it to this terminal/, 20000)) other.key("Enter")
await sleep(12000)
other.shot("away-from-grok")
check("the main agent goes from Grok Build to Pi", mainOf(shop)?.harness === "pi", other.screen())

title("vibest handoff of a helper from Pi to Grok Build")
cmd("vibest handoff " + notes + " --harness grok", { cwd: shop })
await until("Notes is on Grok Build", () => byTitle(shop, "Notes")?.harness === "grok", 60000)
await sleep(6000)
cmd("vibest send " + notes + " -- 'Say hello from the greenhouse.'", { cwd: shop })
await until("Notes answers on Grok Build", () => /Hello from the greenhouse/.test(reply(notes, shop)), 60000)
sessions(shop, "--stopped").forEach((s) => say(brief(s)))
end()
