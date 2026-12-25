// Goes the whole way in the running client, once in light and once in dark, and keeps a picture of every step.
import fs from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const sock = "/tmp/walk.sock"
type Node = { role?: string; key?: string; name?: string; value?: string; states?: Array<string>; children?: Array<Node> }

const run = async (argv: Array<string>, cwd = root) => {
  const p = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]
  if ((await p.exited) !== 0) throw new Error(`${argv.join(" ").slice(0, 200)}: ${stderr.slice(0, 600)}${stdout.slice(0, 300)}`)
  return stdout
}
const inspect = (action: string, ...args: Array<string>) => run(["rune", "inspect", action, "--socket", sock, ...args], work)
const nodes = async () => {
  const all: Array<Node> = []
  const walk = (n: Node) => { all.push(n); n.children?.forEach(walk) }
  walk(JSON.parse(await inspect("tree", "--compact")).tree.accessibility)
  return all
}
const send = async (...events: Array<object>) => { await inspect("input", "--compact", JSON.stringify(events)); await Bun.sleep(400) }
const tap = (key: string) => send({ type: "tap", key })

const go = async (theme: string) => {
  const dir = path.join(out, theme)
  await fs.mkdir(dir, { recursive: true })
  await fs.rm(sock, { force: true })
  let count = 0
  const picture = async (name: string) => {
    const file = `${++count}-${name}.png`
    await inspect("snap", file)
    await fs.rename(path.join(work, file), path.join(dir, file))
  }
  // Waits for something with this key and name; the client asks GitHub again by itself, as it does for a person.
  const see = async (key: string, name: string | undefined, picked?: string, seconds = 40) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      const found = (await nodes()).find((n) => (key === "" || n.key === key) && (name === undefined || n.name === name))
      if (found !== undefined) break
      if (Date.now() > end) {
        await picture("missing")
        const there = (await nodes()).filter((n) => /next|refused|waits|question/.test(n.key ?? "")).map((n) => `${n.key}=${n.name}`)
        throw new Error(`${theme}: no ${key} "${name}"; there is ${there.join(", ")}`)
      }
    }
    console.log(theme, "saw", key, name ?? "")
    if (picked !== undefined) { await Bun.sleep(700); await picture(picked) }
  }
  const slot = Bun.spawn(["bun", "acceptance/walk/walk.ts", "walk"], {
    cwd: root, env: { ...process.env, PATH: `${work}/bin:${process.env.PATH}` },
    stdout: Bun.file(path.join(dir, "slot.log")), stderr: Bun.file(path.join(dir, "slot-errors.log")),
  })
  let client: Bun.Subprocess | undefined
  try {
    for (let i = 0; !(await fs.readFile(path.join(dir, "slot.log"), "utf8").catch(() => "")).includes("ready"); i++) {
      if (i > 240 || slot.exitCode !== null) throw new Error(await fs.readFile(path.join(dir, "slot-errors.log"), "utf8"))
      await Bun.sleep(500)
    }
    // Without --realtime this is the real window of macOS.
    client = Bun.spawn(["env", "-i", "bash", "-c",
      `. ${work}/env.sh; cd ${work}; exec ${root}/packages/desktop/target/debug/vibest-desktop --inspect-socket ${sock} --size 1280x800 --theme ${theme}`],
      { stdout: Bun.file(path.join(dir, "client.log")), stderr: Bun.file(path.join(dir, "client-errors.log")) })
    for (let i = 0; ; i++) {
      if (await nodes().then((all) => all.some((n) => n.key === "input"), () => false)) break
      if (i > 120) throw new Error("the start page did not come: " + (await fs.readFile(path.join(dir, "client-errors.log"), "utf8")).slice(-800))
      await Bun.sleep(500)
    }
    await tap("input")
    await send({ type: "type", text: "Add a cart to the shop." })
    await send({ type: "key", name: "Enter" })
    await Bun.sleep(12_000)
    await tap("panel-add-button")
    await tap("panel-add-item3")
    await see("changes-next", "Commit, push and open a pull request", "changes")
    await run(["screencapture", "-x", path.join(dir, "screen.png")]).catch((error) => console.log(String(error)))
    await tap("changes-next")
    await see("changes-next", "The agent is at it…", "asked")
    await see("changes-next", "Pull request #14", "opened")
    await send({ type: "click", x: 500, y: 705 })
    await send({ type: "type", text: "Say how to pay." })
    await send({ type: "key", name: "Enter" })
    await Bun.sleep(8000)
    await tap("changes-refresh")
    await see("changes-next", "Commit and push", "commit-and-push")
    await tap("changes-next")
    await see("changes-next", "The agent is at it…")
    await see("changes-next", "Pull request #14")
    await tap("changes-next")
    await see("pull-next", "Ready for review", "draft")
    await tap("pull-next")
    await see("pull-next", "Fix the failing checks", "red-checks")
    await tap("pull-next")
    await see("pull-next", "The agent is at it…", "fixing")
    await see("pull-next", "Merge", "green")
    const other = "/private/tmp/other-" + theme
    await run(["git", "clone", "-q", `${work}/github/shop.git`, other])
    const readme = path.join(other, "README.md")
    await fs.writeFile(readme, (await fs.readFile(readme, "utf8")).replace("A small web shop.", "A web shop for books."))
    await run(["git", "commit", "-qam", "For books"], other)
    await run(["git", "push", "-q"], other)
    await tap("pull-refresh")
    await see("pull-next", "Resolve the conflicts", "conflicts")
    await tap("pull-next")
    await see("pull-next", "The agent is at it…")
    await see("pull-next", "Merge", "resolved")
    await fs.writeFile(path.join(work, "github", "refuse"), "Repository rule violations found\n")
    await tap("pull-next")
    await see("question-yes", undefined, "question")
    await tap("question-yes")
    await see("pull-refused", undefined, "refused")
    await fs.rm(path.join(work, "github", "refuse"))
    await tap("pull-next")
    await see("question-yes", undefined)
    await tap("question-yes")
    await see("", "Merged", "merged")
    console.log(await run(["git", "-C", `${work}/github/shop.git`, "log", "--oneline", "main"]))
  } finally {
    client?.kill()
    await client?.exited
    slot.kill("SIGTERM")
    await slot.exited
  }
}
let failed = false
for (const theme of ["light", "dark"])
  await go(theme).catch((error) => { failed = true; console.log(String(error)) })
process.exit(failed ? 1 : 0)
