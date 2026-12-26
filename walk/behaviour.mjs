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
check("without a link the message does not arrive", !/Cart is ready/.test(reply(right, shop)))
cmd("vibest session link " + left + " " + right, { cwd: shop })
cmd("vibest send " + left + " -- 'Write to " + right + " that the cart is ready'", { cwd: shop })
await until("with the link it arrives", () => /Good, Cart is ready/.test(reply(right, shop)))
const environment = json("vibest environment ls", { cwd: shop }).environmentId
const old = cmd("vibest session link '" + JSON.stringify({ environmentId: environment, sessionId: left }) + "' '" + JSON.stringify({ environmentId: environment, sessionId: right }) + "'", { cwd: shop })
check("the old form is refused and says what to write", old.code !== 0 && /full session id/.test(old.out), old.out)
cmd("vibest session unlink " + left + " " + right, { cwd: shop })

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
  fs.writeFileSync(shed.directory + "/plan.md", "Paint the shed green.\n")
  cmd("vibest archive " + shed.sessionId, { cwd: shop })
  cmd("git worktree list; git branch -a; git log --all --oneline -4", { cwd: shop })
}

title("act 5: vibest handoff of the main agent from Pi to Grok Build")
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
await goOn(other, "grok")
one.shot("the-first-terminal")
cmd("vibest result " + main, { cwd: shop })

title("back in the first terminal, on OpenCode")
await goOn(one, "opencode")

title("vibest handoff of a helper from Pi to Grok Build")
cmd("vibest handoff " + notes + " --harness grok", { cwd: shop })
await until("Notes is on Grok Build", () => byTitle(shop, "Notes")?.harness === "grok", 60000)
await sleep(6000)
cmd("vibest send " + notes + " -- 'Say hello from the greenhouse.'", { cwd: shop })
await until("Notes answers on Grok Build", () => /Hello from the greenhouse/.test(reply(notes, shop)), 60000)
sessions(shop, "--stopped").forEach((s) => say(brief(s)))
end()
