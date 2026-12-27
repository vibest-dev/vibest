import fs from "node:fs/promises"
import path from "node:path"

const { Slot, until } = await import(path.resolve("acceptance/src/slot.ts"))
const keep = process.argv.includes("--keep")
const out = path.resolve(process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "/tmp/library-walk")
await fs.mkdir(out, { recursive: true })

const slot = new Slot("library")
await slot.make()

const app = (...argv: string[]) => slot.ok(slot.work, ["herdr-app", ...argv])
const picture = async (name: string) => {
  await fs.writeFile(path.join(out, name + ".status.txt"), await app("status"))
  console.log((await app("shot", path.join(out, name + ".png"))).trim())
}

const open = async (flipped: string[]) => {
  const file = path.join(slot.appHome, "shared.json")
  const shared = JSON.parse(await fs.readFile(file, "utf8"))
  shared["vibest.recent"] = [`environment:${environmentId}:${project.directory}`]
  shared["vibest.environment.panels"] = JSON.stringify({
    [`${environmentId}:${project.projectId}`]: { open: ["library"], active: "library", flipped },
  })
  await fs.writeFile(file, JSON.stringify(shared))
  await slot.start({ app: true })
  await until("the window", async () => (await slot.run(slot.work, ["herdr-app", "status"])).code === 0)
  await Bun.sleep(5_000)
  await app("do", "layout.select", "--stack", "main", "--child", "project-home")
  await Bun.sleep(5_000)
}

const shop = await slot.fixtureRepository("shop", "# shop\n")
await slot.vibest(slot.work, ["server", "start"])
const project = await slot.json(shop, ["project", "add"])
const { directory } = await slot.json(shop, ["api", "project.current"])
const { environmentId } = await slot.json(shop, ["api", "environment.list"])
await slot.stop()

const day = Date.now() / 1000 - 86_400
const make = async (file: string, time: number) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, file)
  await fs.utimes(file, time, time)
}
const name = (n: number) => String(n).padStart(4, "0")
for (let run = 0; run < 250; run++)
  await Promise.all(
    Array.from({ length: 100 }, (_, n) => make(`${directory}/artifacts/run-${name(run)}/log-${name(n)}.txt`, day - run)),
  )
await Promise.all(Array.from({ length: 5_000 }, (_, n) => make(`${directory}/artifacts/big/page-${name(n)}.md`, day - n)))
for (let n = 1; n <= 5; n++) await make(`${directory}/artifacts/run-0007/newest-${n}.md`, day + 3600 * (6 - n))
console.log(
"files:", (await fs.readdir(directory, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).length)

try {
  await open([])
  await picture("1-opened")
  for (let n = 1; n <= 20; n++) await slot.vibest(shop, ["issue", "create", "Event " + n])
  await Bun.sleep(1_000)
  await picture("2-after-20-events")
  await slot.stop()

  await open(["library:artifacts", "library:artifacts/big"])
  await picture("3-folder-of-5000-open")
  if (keep) console.log("left running, pid", (await fs.readFile(slot.appPidFile, "utf8")).trim(), "- remove with: bun acceptance/src/main.ts remove library")
} finally {
  if (!keep) await slot.remove()
}
