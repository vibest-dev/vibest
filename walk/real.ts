// A vibestd and a herdr-core of its own with real sessions of Pi and a made-up model, for the walk of steps-restart.json:
// bun real.ts <Vibest.app>
import { Slot, until } from "../acceptance/src/slot.ts"

const SESSIONS = { shop: 3, docs: 2, notes: 1 }
const slot = new Slot("walk")
let model: Awaited<ReturnType<typeof slot.liveModel>> | undefined

try {
  await slot.make()

  for (const name of Object.keys(SESSIONS)) {
    const dir = await slot.fixtureRepository(name, `# ${name}\n`)
    await slot.ok(dir, ["git", "remote", "add", "origin", `https://github.com/me/${name}.git`])
  }

  model = await slot.liveModel()
  await slot.start()
  await Bun.$`echo "PS1='%1~ %# '" >> ${slot.home}/.zshrc`
  const { environmentId } = await slot.json<{ environmentId: string }>(slot.work, ["environment", "ls"])
  const names: Record<string, string> = {}

  for (const [name, count] of Object.entries(SESSIONS)) {
    const dir = slot.repo(name)
    await slot.vibest(dir, ["project", "add"])

    for (let number = 1; number <= count; number++) {
      const opened = await slot.vibest(dir, ["--harness", "pi", "--runtime", "hc", "--detach"], 90_000)
      const id = opened.match(/ses_[0-9A-Za-z]{26}/)![0]
      const isOpen = async () =>
        (await slot.json<{ data: Array<{ sessionId: string; state: string }> }>(dir, ["ls"])).data.some(
          (one) => one.sessionId === id && one.state === "open",
        )
      await until(`${name} ${number}`, isOpen, 90_000)
      names[`${name} ${number}`] = `session:${environmentId}:${id}`
    }
  }

  console.log(names)
  const world = `${slot.work}/world.json`
  await Bun.write(world, JSON.stringify({ env: slot.env(), names }))
  const walk = Bun.spawn(["python3", `${import.meta.dir}/walk.py`, process.argv[2]!, world], {
    stdio: ["ignore", "inherit", "inherit"],
  })
  process.exitCode = await walk.exited
} finally {
  model?.stop()
  await slot.remove()
}
