// Act 5: what is new in 0.0.8.
import { byTitle, brief, check, cmd, end, firstStart, heard, helper, HOME, install, json, mainOf, reply, say, sessions, settled, setUpAgy, sleep, terminal, title, until } from "./lib.mjs"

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

title("act 5: vibest handoff of the main agent from Pi to Grok Build")
cmd("vibest handoff " + main + " --harness grok", { cwd: shop })
await until("the main agent is on Grok Build", () => mainOf(shop)?.harness === "grok")
await sleep(8000)
one.shot("after-handoff-same-terminal")
await settled(main, shop)
cmd("vibest ls | head -c 900", { cwd: shop })
await one.type("What did we talk about?")
await sleep(8000)
one.shot("asked-in-the-terminal")
let told = reply(main, shop)
if (!/We talked about this/.test(told)) { cmd("vibest send " + main + " -- 'What did we talk about?'", { cwd: shop }); await settled(main, shop); await sleep(3000); told = reply(main, shop); one.shot("asked-with-send") }
check("Grok Build knows what was said to Pi", /12 euro/.test(told) && /Ines/.test(told), told)
cmd("vibest result " + main, { cwd: shop })
heard().slice(-3).forEach((h) => say("asked:", JSON.stringify(h.said)))

title("the same with vibest --resume <id> --harness opencode in another terminal")
const three = terminal("second", shop)
await three.type("vibest --resume " + main + " --harness opencode")
await sleep(5000)
three.shot("resume-asks")
three.key("Enter")
await until("the main agent is on OpenCode", () => mainOf(shop)?.harness === "opencode", 60000)
await sleep(8000)
three.shot("on-opencode")
one.shot("the-first-terminal")
await three.type("What did we talk about?")
await three.wait("OpenCode knows it too", /We talked about this/, 40000)
three.shot("opencode-knows")
sessions(shop).forEach((s) => say(brief(s)))
end()
