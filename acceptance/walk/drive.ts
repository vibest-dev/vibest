// Comments on a live page in the running client, with the real mouse and keys, once in light and once in dark. Every step
// leaves a picture of the screen, and a step that fails does not end the walk.
import fs from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const sock = "/tmp/walk.sock"
type Node = { role?: string; key?: string; name?: string; value?: string; states?: Array<string>; bounds?: Array<number>; children?: Array<Node> }

const run = async (argv: Array<string>, cwd = root) => {
  const p = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]
  if ((await p.exited) !== 0) throw new Error(`${argv.join(" ").slice(0, 200)}: ${stderr.slice(0, 600)}${stdout.slice(0, 300)}`)
  return stdout
}
const act = (...args: Array<string | number>) => run(["act", ...args.map(String)])
const inspect = (action: string, ...args: Array<string>) => run(["rune", "inspect", action, "--socket", sock, ...args], work)
const nodes = async () => {
  const all: Array<Node> = []
  const walk = (n: Node) => { all.push(n); n.children?.forEach(walk) }
  walk(JSON.parse(await inspect("tree", "--compact")).tree.accessibility)
  return all
}
const send = async (...events: Array<object>) => { await inspect("input", "--compact", JSON.stringify(events)); await Bun.sleep(400) }
const tap = (key: string) => send({ type: "tap", key })
const KEY = { tab: 48, enter: 36, escape: 53, a: 0, c: 8, v: 9 }

let bad = 0
const go = async (theme: string) => {
  const dir = path.join(out, theme)
  await fs.mkdir(dir, { recursive: true })
  await fs.rm(sock, { force: true })
  const log = (...words: Array<unknown>) => { console.log(theme, ...words); return fs.appendFile(path.join(dir, "log.txt"), words.map((w) => typeof w === "string" ? w : JSON.stringify(w)).join(" ") + "\n") }
  let count = 0
  let frame = [0, 0, 1280, 800]
  const picture = async (name: string) => {
    const file = `${String(++count).padStart(2, "0")}-${name}.png`
    await run(["screencapture", "-x", "-R", frame.join(","), path.join(dir, file)]).catch((error) => log(String(error)))
  }
  const dump = async (name: string) => fs.writeFile(path.join(dir, name + ".tsv"), (await nodes()).map((n) => [n.role, n.key, n.name, n.value, n.states?.join(" "), n.bounds?.map(Math.round).join(",")].map((x) => x ?? "").join("\t")).join("\n"))
  const find = async (is: (n: Node) => boolean, what: string, seconds = 20) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      const found = (await nodes()).find(is)
      if (found !== undefined) return found
      if (Date.now() > end) throw new Error("not there: " + what)
    }
  }
  const byKey = (key: string, seconds?: number) => find((n) => n.key === key, key, seconds)
  const byName = (name: string, seconds?: number) => find((n) => n.name === name, name, seconds)
  const middle = (n: Node) => { const [x = 0, y = 0, w = 0, h = 0] = n.bounds ?? []; return [frame[0]! + x + w / 2, frame[1]! + y + h / 2] as const }
  const press = async (n: Node) => { await act("click", ...middle(n)); await Bun.sleep(500) }
  const step = async (name: string, what: () => Promise<unknown>) => {
    try { const said = await what(); await log("ok  ", name, said ?? "") } catch (error) { bad++; await log("FAIL", name, String(error)); await dump("tree-" + name.replaceAll(" ", "-")).catch(() => {}) }
    await picture(name.replaceAll(" ", "-"))
  }
  const slot = Bun.spawn(["bun", "acceptance/walk/walk.ts", "walk"], {
    cwd: root, stdout: Bun.file(path.join(dir, "slot.log")), stderr: Bun.file(path.join(dir, "slot-errors.log")),
  })
  let client: Bun.Subprocess | undefined
  try {
    for (let i = 0; !(await fs.readFile(path.join(dir, "slot.log"), "utf8").catch(() => "")).includes("ready"); i++) {
      if (i > 240 || slot.exitCode !== null) throw new Error(await fs.readFile(path.join(dir, "slot-errors.log"), "utf8"))
      await Bun.sleep(500)
    }
    client = Bun.spawn(["env", "-i", "bash", "-c",
      `. ${work}/env.sh; cd ${work}; exec ${root}/packages/desktop/target/debug/vibest-desktop --inspect-socket ${sock} --size 1280x800 --theme ${theme}`],
      { stdout: Bun.file(path.join(dir, "client.log")), stderr: Bun.file(path.join(dir, "client-errors.log")) })
    await (async () => { for (let i = 0; ; i++) { if (await nodes().then((all) => all.some((n) => n.key === "input"), () => false)) return; if (i > 120) throw new Error("no start page: " + (await fs.readFile(path.join(dir, "client-errors.log"), "utf8")).slice(-800)); await Bun.sleep(500) } })()
    frame = (await act("window", client.pid)).trim().split(" ").map(Number)
    await log("window", frame)
    await tap("input")
    await send({ type: "type", text: "Where is the page?" })
    await send({ type: "key", name: "Enter" })
    await Bun.sleep(9000)
    // What stands on the screen there, line by line: neither a page nor a terminal is in Rune's tree.
    const lines = async (rect: Array<number>) => {
      const shot = path.join(dir, "read.png")
      await run(["screencapture", "-x", "-R", rect.join(","), shot])
      return (await act("words", shot)).trim().split("\n").map((line) => {
        const [x, y, ...words] = line.split(" ")
        return [rect[0]! + Number(x) * rect[2]!, rect[1]! + Number(y) * rect[3]!, words.join(" ")] as const
      })
    }
    await step("from the conversation", async () => {
      const said = await lines([frame[0]! + 268, frame[1]! + 46, 500, 740])
      const line = said.find(([, , words]) => /page is in/.test(words))
      if (line === undefined) throw new Error(JSON.stringify(said))
      await act("click", line[0] + 40, line[1], "cmd")
      await byName("Preview", 10)
      await Bun.sleep(2500)
    })
    await step("files", async () => {
      await tap("panel-add-button")
      await press(await find((n) => n.name === "Files" && /item/i.test(n.role ?? ""), "Files in the menu"))
      const folder = await find((n) => n.name === "site" && /tree/i.test(n.role ?? ""), "the folder")
      if (folder.states?.includes("collapsed") === true) await press(folder)
      await press(await find((n) => n.name === "pricing.html" && /tree/i.test(n.role ?? ""), "the file in the tree"))
      await press(await byKey("files-toggle-tree"))
    })
    let at = [0, 0, 0, 0]
    // The place of the page in the window: what the layer of comments covers.
    const button = async () => press(await find((n) => n.key?.startsWith("page-comment-") === true && n.name === "Comment", "the button"))
    const inPage = (x: number, y: number) => [frame[0]! + at[0]! + x, frame[1]! + at[1]! + y] as const
    await step("live", async () => { await find((n) => n.key?.startsWith("page-comment-") === true && n.name === "Comment", "the button"); await Bun.sleep(2500) })
    await step("place", async () => {
      at = (await find((n) => n.name === "Page" && n.role === "group", "the page")).bounds!
      return at
    })
    await dump("tree")
    const read = async () => (await lines([...inPage(0, 0), at[2]!, at[3]!])).map(([, , words]) => words).join(" ")
    const y = async () => { let said = ""; for (let i = 0; i < 4; i++) { said = await read(); const at = /shut, ?y ?(\d+)/.exec(said)?.[1]; if (at) return at; await Bun.sleep(400) } return said }
    await step("name", async () => { await act("click", ...inPage(80, 201)); await Bun.sleep(700); await act("type", "Ann"); await Bun.sleep(300); return await read() })
    await step("tab", async () => { await act("key", KEY.tab); await Bun.sleep(500) })
    await step("typing", async () => { await act("type", "ann@x.org"); await Bun.sleep(200); return await read() })
    await step("copy and paste", async () => { await act("key", KEY.a, "cmd"); await act("key", KEY.c, "cmd"); await act("key", KEY.v, "cmd"); await act("key", KEY.v, "cmd") })
    await step("enter", async () => { await act("key", KEY.enter); await Bun.sleep(300); const said = await read(); if (!/Hello Ann, ?ann@x\.organn@x\.org/.test(said)) throw new Error(said); return "both fields" })
    await step("tab out", async () => {
      const seen: Array<string> = []
      for (let i = 0; i < 5; i++) { await act("key", KEY.tab); await Bun.sleep(150); seen.push((await nodes()).find((n) => n.states?.includes("focused"))?.key ?? "-") }
      return seen
    })
    await step("scroll", async () => { await act("wheel", ...inPage(200, 300), -20, 15) })
    await step("scroll back", async () => { await act("wheel", ...inPage(200, 300), 30, 15) })
    const film = Bun.spawn(["screencapture", "-v", "-R", frame.join(","), path.join(dir, "film.mov")], { stdin: "pipe", stdout: "ignore", stderr: Bun.file(path.join(dir, "film.log")) })
    await step("over", async () => { await button(); await act("move", ...inPage(240, 395)); await act("move", ...inPage(245, 400)); await Bun.sleep(500) })
    const words = async (text: string) => { await byKey("page-comment-card"); await act("type", text); await picture("written"); await press(await byKey("page-comment-keep")) }
    await step("point", async () => { await act("click", ...inPage(245, 400)); await words("Say how many people it is for.") })
    await step("second", async () => { await act("click", ...inPage(80, 120)); await words("Say how long the trial is.") })
    const tool = async (name: string) => press(await byKey("page-tool-" + name))
    await step("box", async () => { await tool("Box"); await act("drag", ...inPage(170, 275), ...inPage(320, 505)); await words("Set this plan apart from the others.") })
    await step("arrow", async () => { await tool("Arrow"); await act("drag", ...inPage(400, 60), ...inPage(112, 112)); await words("Make this larger.") })
    await step("pen", async () => { await tool("Pen"); await act("drag", ...inPage(30, 590), ...inPage(200, 602), ...inPage(420, 588)); await words("Leave this row out.") })
    const marks = async () => (await nodes()).filter((n) => /^page-marks.*-mark-\d/.test(n.key ?? "")).map((n) => [n.key, n.name, n.bounds?.map(Math.round)])
    await step("scroll while commenting", async () => { const before = await marks(); await act("wheel", ...inPage(200, 300), -10, 6); await Bun.sleep(400); return [before, await marks()] })
    await step("follow", async () => {
      await button()
      const scroll = act("wheel", ...inPage(200, 300), -6, 60)
      for (let i = 0; i < 8; i++) await picture("following")
      await scroll
      return await marks()
    })
    await step("scroll up", async () => { await act("wheel", ...inPage(200, 300), 6, 45); await Bun.sleep(300); return await marks() })
    await step("number", async () => { await press(await find((n) => /-mark-1$/.test(n.key ?? ""), "number 1")); await byKey("page-comment-card") })
    await step("closed", async () => { await act("key", KEY.escape) })
    await step("agents", async () => { await press(await byKey("comments-agent")); await find((n) => n.key?.includes("agent-") === true, "an agent in the menu", 5); await picture("menu"); await act("key", KEY.escape); await Bun.sleep(400) })
    await step("folders", async () => {
      const all = await fs.readdir(path.join(work, "vibest"))
      const own = all.filter((name) => name.startsWith("desktop"))
      if (own.join() !== "desktop-prototype") throw new Error(own.join())
      return own
    })
    const stood = await y()
    await step("sent", async () => { await press(await byKey("comments-send")); await find((n) => /Working/.test(n.name ?? "") && /^page-mark/.test(n.key ?? ""), "a mark at work", 10); return await marks() })
    await step("answered", async () => { await find((n) => /Answered/.test(n.name ?? "") && /^page-mark/.test(n.key ?? ""), "an answered mark", 60); await Bun.sleep(3000); return await marks() })
    await step("kept scroll", async () => { const [now, said] = [await y(), await read()]; if (now !== stood || now === "0" || !/10 people/.test(said)) throw new Error(`${stood} ${now} ${said}`); return now })
    film.kill("SIGINT")
    await Promise.race([film.exited, Bun.sleep(8000)])
    film.kill("SIGKILL")
    await fs.cp(path.join(work, "vibest/projects"), path.join(dir, "sent"), { recursive: true, filter: (from) => !/\.(png|sock)$/.test(from) ? true : /comment-/.test(from) }).catch((error) => log(String(error)))
    await step("link", async () => { await act("wheel", ...inPage(200, 300), 40, 10); await act("click", ...inPage(88, 44)); await Bun.sleep(1500) })
    await fs.copyFile(path.join(work, "asked.txt"), path.join(dir, "asked.txt")).catch(() => {})
    const project = path.join(work, "vibest/projects", (await fs.readdir(path.join(work, "vibest/projects"))).find((name) => name.startsWith("prj_"))!)
    await fs.cp(path.join(root, "acceptance/walk"), path.join(project, "artifacts"), { recursive: true, filter: (from) => !/\.(ts|swift)$/.test(from) })
    const live = async () => { await find((n) => n.key?.startsWith("page-comment-") === true && n.name === "Comment", "the button"); await Bun.sleep(2000); at = (await find((n) => n.name === "Page" && n.role === "group", "the page")).bounds! }
    await step("library", async () => {
      await tap("panel-add-button")
      await press(await find((n) => n.name === "Library" && /item/i.test(n.role ?? ""), "Library in the menu"))
      await press(await find((n) => /^recent-.*pricing\.html$/.test(n.key ?? ""), "the page in the Library"))
      await live()
    })
    await dump("tree-of-library")
    await step("attention", async () => {
      const session = (await fs.readdir(path.join(project, "sessions"))).find((name) => name.startsWith("ses_"))!
      await run(["bash", "-c", `. ${work}/env.sh; cd ${work}/repos/shop; VIBEST_SESSION_ID=${session} vibest attention open 'Are these prices right? See artifacts/pricing.html'`])
      await tap("attention")
      await Bun.sleep(1500)
      await dump("tree-of-attention")
      await press(await byKey("ev-doc-pricing.html"))
      await live()
    })
    await step("comment in attention", async () => {
      await button(); await act("click", ...inPage(80, 110)); await words("Say what they pay for."); await press(await byKey("comments-send"))
      await find((n) => /Working/.test(n.name ?? "") && /^page-mark/.test(n.key ?? ""), "a mark at work", 10)
    })
    await dump("tree-in-attention")
  } catch (error) {
    bad++
    await log("FAIL", String(error))
    await picture("end")
  } finally {
    client?.kill()
    await client?.exited
    slot.kill("SIGTERM")
    await slot.exited
  }
}
for (const theme of ["light", "dark"]) await go(theme)
process.exit(bad === 0 ? 0 : 1)
