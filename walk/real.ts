// The vibestd of a release and a herdr-core of its own, with real sessions of Pi and a made-up model, for the walk of
// steps-restart.json: bun real.ts <Vibest.app>
import { Slot, until } from "../acceptance/src/slot.ts"
import {
  entryRun,
  entryRunMessage,
  type Message,
  nextEntryRun,
  reply,
  sseHeaders,
  text,
} from "../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../e2e/src/world/shadow.ts"

const SESSIONS = { shop: 3, docs: 2, notes: 1 }
const FORM = `yes = Button(Text("Yes"), action=Event("reply", userMessage="Take the card."))
words = Text("The shop takes no cards today.\\n\\nTwo of them could work from Monday.\\n\\n\`\`\`sh\\nshop cards add visa\\nshop cards add maestro\\n\`\`\`")
note = TextField("What to change", $/note, _, "longText")
root = Column([words, note, yes])`
/** What the made-up model answers at length, and what it says then. */
const ASKED = "How do I publish the shop?"
const ANSWER =
  "Check the cart once more first.\n\nThen mark it and send the mark.\n\n```sh\ngit tag v1.2.3\ngit push origin v1.2.3\n```\n\nThat is all."
const slot = new Slot("walk")
const names: Record<string, string> = {}
let model: { stop: () => void } | undefined

type Listed = {
  data: Array<{ sessionId: string; title: string; state: string; execution: { outcome: string | null } | null }>
}
type Asked = { data: Array<{ attentionId: string }> }

const session = async (dir: string, id: string) =>
  (await slot.json<Listed>(dir, ["ls", "--stopped"])).data.find((one) => one.sessionId === id)

/** A model for Pi that runs what entryRunMessage says, answers one question at length and says "ok" to the rest. */
const madeUpModel = async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (request) => {
      const { messages = [] } = (await request.json()) as { messages?: Array<Message> }
      const last = messages.at(-1)
      const words = last?.role === "user" && text(last).includes(ASKED) ? ANSWER : "ok"

      return new Response(entryRun(messages) ?? reply(words), { headers: sseHeaders })
    },
  })
  await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${server.port}/v1` } })
  for (const name of Object.keys(SESSIONS)) await piTrust(slot.pi, slot.repo(name))

  return { stop: () => void server.stop(true) }
}

/** Has a session start an agent in its own directory, and waits for the answer of that one. */
const startAgent = async (dir: string, id: string) => {
  const run = `vibest run --harness pi --worktree ${id} --title 'Check the links' -- '${ASKED}'`
  await slot.vibest(dir, ["send", id, "--", entryRunMessage(nextEntryRun(), run)])
  const started = async () =>
    (await slot.json<Listed>(dir, ["ls", "--stopped"])).data.find((one) => one.title === "Check the links")
  await until("the answer of the agent", async () => (await started())?.execution?.outcome === "completed", 90_000)

  return (await started())!.sessionId
}

/** Opens a session, with a first prompt or without, and waits until it is at rest. */
const open = async (dir: string, prompt?: string) => {
  const task = prompt === undefined ? [] : ["--", prompt]
  const opened = await slot.vibest(dir, ["--harness", "pi", "--runtime", "hc", "--detach", ...task], 90_000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened)![0]
  const isAtRest = async () => {
    const now = await session(dir, id)

    return now?.state === "open" && (prompt === undefined || now.execution?.outcome === "completed")
  }
  await until(id, isAtRest, 90_000)

  return id
}

/** Has a session ask with a form, and stops it. */
const askAndStop = async (dir: string, id: string) => {
  const form = `${slot.work}/form.a2ui`
  await Bun.write(form, FORM)
  const ask = `vibest attention open 'Which card do we accept?' --ui ${form}`
  await slot.vibest(dir, ["send", id, "--", entryRunMessage(nextEntryRun(), ask)])
  await until("the end of the turn that asks", async () => (await session(dir, id))?.execution?.outcome === "completed")
  const [asked] = (await slot.json<Asked>(dir, ["attention", "ls"])).data
  await slot.vibest(dir, ["stop", id])
  await until("the session to stop", async () => (await session(dir, id))?.state === "stopped")

  return asked!.attentionId
}

try {
  await slot.make()

  for (const name of Object.keys(SESSIONS)) {
    const dir = await slot.fixtureRepository(name, `# ${name}\n`)
    await slot.ok(dir, ["git", "remote", "add", "origin", `https://github.com/me/${name}.git`])
  }

  model = await madeUpModel()
  await slot.start()
  await Bun.$`echo "PS1='%1~ %# '" >> ${slot.home}/.zshrc`
  const { environmentId } = await slot.json<{ environmentId: string }>(slot.work, ["environment", "ls"])
  names.environment = environmentId

  for (const [name, count] of Object.entries(SESSIONS)) {
    const dir = slot.repo(name)
    await slot.vibest(dir, ["project", "add"])

    for (let number = 1; number <= count; number++) {
      const one = `${name} ${number}`
      const id = await open(dir, one === "shop 1" ? "Say hello to the shop." : undefined)
      names[one] = `session:${environmentId}:${id}`
      names[`id of ${one}`] = id
      if (one === "docs 2") names.question = await askAndStop(dir, id)
      if (one === "notes 1") names.helper = `${environmentId}:${await startAgent(dir, id)}`
    }
  }

  names.issue = (
    await slot.json<{ issueId: string }>(slot.repo("shop"), ["issue", "create", "Open on Sundays"])
  ).issueId
  names.file = `${slot.work}/till.txt`
  await Bun.write(names.file, "The till takes cards.\n")

  // What an earlier client saved, when there is one.
  const state = Bun.file(`${import.meta.dir}/state.json`)

  if (!process.env.FRESH && (await state.exists())) {
    const text = (await state.text()).replace(/\{([^{}"\n]+)\}/g, (all, name: string) => names[name] ?? all)
    await Bun.write(`${slot.vibestHome}/desktop/state.json`, text)
  }

  console.log(await slot.vibest(slot.work, ["--version"]), names)
  const world = `${slot.work}/world.json`
  await Bun.write(world, JSON.stringify({ env: slot.env(), names }))
  const walk = Bun.spawn(["python3", `${import.meta.dir}/walk.py`, process.argv[2]!, world], {
    stdio: ["ignore", "inherit", "inherit"],
  })
  process.exitCode = await walk.exited
  console.log("docs afterwards:", await slot.vibest(slot.repo("docs"), ["attention", "ls", "--all"]))
  console.log(await slot.vibest(slot.repo("docs"), ["ls", "--stopped"]))
  const out = `${import.meta.dir}/${process.env.OUT ?? "out"}/`
  await Bun.$`cp ${slot.vibestHome}/desktop/state.json ${out}state-afterwards.json`.nothrow()
  // The copy that the new sidebar makes of what an earlier client saved.
  await Bun.$`cp ${slot.vibestHome}/desktop/state.before-sidebar.json ${out}`.nothrow()
} finally {
  model?.stop()
  await slot.remove()
}
