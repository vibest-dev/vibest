// An account as a person has it after some weeks, with the vibestd of a release, a herdr-core and Pi with a made-up model, and
// a second computer beside it: bun owner.ts <Vibest.app>, or without an app to see the account alone.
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

type Listed = {
  environmentId: string
  sessionId: string
  parentSessionId: string | null
  remoteParent?: { sessionId: string }
  title: string
  state: string
  createdAt: number
  directory: string
  execution: { outcome: string | null } | null
}

const PROJECTS = ["shop", "docs", "notes", "shelf"]
const LONG = "Write the release notes for the shop and everything that came with it"
const ANSWER =
  "Check the cart once more first.\n\nThen mark it and send the mark.\n\n```sh\ngit tag v1.2.3\ngit push origin v1.2.3\n```\n\nThat is all."
const here = new Slot("walk")
const mini = new Slot("mini")
// herdr-core reaches another one by the name of its session, not by a socket.
const { HC_SOCKET: _, ...ofMini } = mini.env()
mini.env = () => ({ ...ofMini, HC_SESSION: "mini" }) as unknown as ReturnType<Slot["env"]>
const out = `${import.meta.dir}/${process.env.OUT ?? "out"}`
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const all = async (slot: Slot) =>
  (await slot.json<{ data: Array<Listed> }>(slot.work, ["ls", "--all", "--stopped", "--limit", "500"])).data

/** Answers everything in the same words, runs what entryRunMessage says, and never ends what it goes on with. */
const model = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (request) => {
    const { messages = [] } = (await request.json()) as { messages?: Array<Message> }
    const last = messages.at(-1)
    if (last?.role === "user" && text(last).includes("Go on with")) {
      const [first] = reply("I read what has changed.").split(/(?<=\n\n)/)
      const open = new ReadableStream({ start: (to) => to.enqueue(new TextEncoder().encode(first)) })

      return new Response(open, { headers: sseHeaders })
    }

    return new Response(entryRun(messages) ?? reply(ANSWER), { headers: sseHeaders })
  },
})

const rests = (one: Listed | undefined) => one?.state === "open" && one.execution?.outcome === "completed"

/** Opens a main conversation, which is called as its first words, and waits for the answer. */
const open = async (slot: Slot, project: string, title: string) => {
  const args = ["--harness", "pi", "--runtime", "hc", "--detach", "--", title]
  const id = /ses_[0-9A-Za-z]{26}/.exec(await slot.vibest(slot.repo(project), args, 90_000))![0]
  await until(title, async () => rests((await all(slot)).find((one) => one.sessionId === id)), 120_000).catch(
    async (why) => {
      console.log(JSON.stringify(await all(slot), null, 1), await slot.vibest(slot.work, ["read", id]))
      throw why
    },
  )

  return id
}

/** Has a conversation start agents, waits for their answers and ends all but those that are to stay. */
const helpers = async (
  project: string,
  id: string,
  titles: ReadonlyArray<string>,
  stay: ReadonlyArray<string> = [],
) => {
  for (let from = 0; from < titles.length; from += 5) {
    const some = titles.slice(from, from + 5)
    const run = `for title in ${some.map(quote).join(" ")}; do vibest run --worktree ${id} --title "$title" -- "$title, please."; done`
    await here.vibest(here.repo(project), ["send", id, "--", entryRunMessage(nextEntryRun(), run)])
    const started = async () =>
      (await all(here)).filter((one) => one.parentSessionId === id && some.includes(one.title))
    await until(
      `${some[0]} and ${some.length - 1} more`,
      async () => {
        const now = await started()

        return now.length === some.length && now.every(rests)
      },
      180_000,
    )
    await until("the end of the turn that starts them", async () =>
      rests((await all(here)).find((one) => one.sessionId === id)),
    )
    for (const one of await started())
      if (!stay.includes(one.title)) await here.vibest(here.work, ["stop", one.sessionId])
  }
}

const ended = async (slot: Slot, project: string, titles: ReadonlyArray<string>) => {
  for (const title of titles) await slot.vibest(slot.work, ["stop", await open(slot, project, title)])
}

const parentOf = (one: Listed) => one.parentSessionId ?? one.remoteParent?.sessionId ?? ""

/** The rows that vibest ls gives: what runs under nothing that is still there, and an ended one of the person with an agent alive. */
const rowsOf = (sessions: ReadonlyArray<Listed>) => {
  const there = new Map(sessions.filter((one) => one.state !== "archived").map((one) => [one.sessionId, one]))
  const above = (one: Listed) => {
    const found: Array<Listed> = []
    for (let by = there.get(parentOf(one)); by; by = there.get(parentOf(by))) found.push(by)

    return found
  }
  const lives = (one: Listed) => one.state !== "stopped"
  const has = new Set([...there.values()].filter(lives).flatMap((one) => above(one).map((by) => by.sessionId)))
  const isRow = (one: Listed) =>
    lives(one) ? !above(one).some((by) => lives(by) || !parentOf(by)) : !parentOf(one) && has.has(one.sessionId)

  return [...there.values()].filter(isRow).sort((a, b) => a.createdAt - b.createdAt)
}

await Bun.$`mkdir -p ${out}`

try {
  for (const slot of [here, mini]) {
    await slot.make()
    await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${model.port}/v1` } })
    for (const name of slot === here ? PROJECTS : ["shop"]) {
      const dir = slot === here ? await slot.fixtureRepository(name, `# ${name}\n`) : slot.repo(name)
      // An agent there starts at the commit that is here.
      if (slot === mini) await Bun.$`git clone -q ${here.repo(name)} ${dir} && git -C ${dir} remote remove origin`
      await slot.ok(dir, ["git", "remote", "add", "origin", `https://github.com/me/${name}.git`])
      await piTrust(slot.pi, dir)
    }
    await slot.start()
    await Bun.$`echo "PS1='%1~ %# '" >> ${slot.home}/.zshrc`
    for (const name of slot === here ? PROJECTS : ["shop"]) await slot.vibest(slot.repo(name), ["project", "add"])
  }
  // Beside vibest itself, which comes first on the PATH of the slot.
  const ssh = `${here.env().PATH.split(":")[0]}/ssh`
  const late = `${here.work}/late`
  // The way to the second computer: what ssh would run there, with the environment that it has there.
  const there = Object.entries(mini.env()).map(([name, value]) => `${name}=${quote(value)}`)
  await Bun.write(
    ssh,
    `#!/bin/bash
[ "$1" = -G ] && { echo "hostname $3"; exit 0; }
host=
while [ $# -gt 0 ]; do
  case "$1" in
    -O) exit 0;;
    -[bcDEeFIiJLlmopQRSWw]) shift 2;;
    --) shift; [ -z "$host" ] && { host=$1; shift; }; break;;
    -*) shift;;
    *) [ -n "$host" ] && break; host=$1; shift;;
  esac
done
# While that file is there, the other computer does not answer.
while [ -e ${late} ]; do sleep 0.2; done
echo $$ >> ${late}.pids
exec env -i ${there.join(" ")} bash -c "$*"
`,
  )
  await Bun.$`chmod 755 ${ssh}`

  console.log(await here.vibest(here.work, ["environment", "add", "mac-mini", "mini-host"], 120_000))
  type Peers = { environmentId: string; data: Array<{ environmentId: string; status: string }> }
  await until(
    "the second computer",
    async () => (await here.json<Peers>(here.work, ["environment", "ls"])).data[0]?.status === "connected",
  )
  console.log(await here.vibest(here.work, ["environment", "ls"]))

  const began = Date.now()
  const checkout = await open(here, "shop", "Sort out the checkout")
  await helpers(
    "shop",
    checkout,
    [
      "Read the old checkout",
      "Try a cart without goods",
      "Try a cart with a coupon",
      "Look for slow pages",
      "Write a test for the till",
      "Ask what a refund needs",
      "Compare two tills",
      "Clean the test data",
      "Count what is left in the stock",
    ],
    ["Count what is left in the stock"],
  )
  await here.vibest(here.work, ["stop", checkout])
  const spring = await open(here, "shop", "Older plans for the spring")
  await helpers(
    "shop",
    spring,
    [
      "Find last year's plans",
      "List the spring goods",
      "Draw the window",
      "Sum up the costs",
      "Check the prices again",
    ],
    ["Check the prices again"],
  )
  await here.vibest(here.work, ["archive", spring])
  const move = await open(here, "shop", "Move the till to the mini")
  const far = "vibest run --environment mac-mini --harness pi --title 'Set up the till' -- 'Set up the till, please.'"
  await here.vibest(here.repo("shop"), ["send", move, "--", entryRunMessage(nextEntryRun(), far)])
  await until(
    "Set up the till",
    async () => rests((await all(mini)).find((one) => one.title === "Set up the till")),
    180_000,
  ).catch(async (why) => {
    console.log(JSON.stringify(await all(mini), null, 1), await here.vibest(here.work, ["read", move]))
    throw why
  })
  await until("the end of the turn that starts it", async () =>
    rests((await all(here)).find((one) => one.sessionId === move)),
  )
  await here.vibest(here.work, ["stop", move])
  await ended(mini, "shop", ["Free some space on the mini", "Start the till at noon", "Measure the start of the shop"])
  await open(mini, "shop", "Try it on the mini")
  await ended(here, "shop", [
    "What does the coupon do?",
    "Which day is quiet?",
    "Order more bags",
    "Greet people by name",
    "Say when we close",
    "Why is the first page slow?",
    "Move the pictures",
    "Add a second address",
    "Take cards at the till",
    "Name the new colours",
    "Fix the retry test",
    "How do I publish the shop?",
    "Paint the door",
    "Write the sign",
    "Sweep the yard",
    "Change the lamp",
    "Call the printer",
    "Book the van",
    "Sort the receipts",
    "Fold the leaflets",
    "Water the plants",
    "Pick the music",
  ])
  // A project where everything has ended.
  const shelf = await open(here, "shelf", "Label the shelf")
  await helpers("shelf", shelf, ["Count the jars", "Measure the boards"])
  await here.vibest(here.work, ["stop", shelf])
  const notes = await open(here, "shop", LONG)
  await helpers("shop", notes, [
    "Read the commits of May",
    "Read the commits of June",
    "Read the commits of July",
    "Collect the pictures",
    "Check every link of the notes",
    "Ask who wrote what",
    "Shorten the first part",
    "Read it once more",
  ])
  const guide = await open(here, "docs", "Put the guide in order")
  await helpers(
    "docs",
    guide,
    ["List the pages of the guide", "Find pages that say the same", "Pictures for the guide"],
    ["Pictures for the guide"],
  )
  await here.vibest(here.work, ["archive", guide])
  await ended(here, "docs", [
    "What is on the first page?",
    "Translate the start page",
    "Find dead links",
    "Explain the coupon",
    "Add an index",
    "Write about refunds",
  ])
  const first = await open(here, "docs", "Rewrite the first page")
  await helpers("docs", first, [
    "Try three first lines",
    "Ask two readers",
    "Check the spelling",
    "Shorten the menu",
    "Try it on a phone",
    "Compare with the old page",
    "Look at it in the dark",
  ])
  await open(here, "notes", "Sort the notes of May")
  await here.vibest(here.work, ["send", notes, "--", "Go on with the notes, all of them."])
  await until(
    "the notes to be written",
    async () => (await all(here)).find((one) => one.sessionId === notes)?.execution?.outcome === null,
  )

  const sessions = [...(await all(here)), ...(await all(mini))]
  const rows = rowsOf(sessions)
  const key = (one: Listed) => `session:${one.environmentId}:${one.sessionId}`
  const projectOf = (one: Listed) => `github.com/me/${/repos\/([a-z]+)/.exec(one.directory)![1]}`
  const many = (state: string) => sessions.filter((one) => one.state === state).length
  console.log(
    `${sessions.length} conversations in ${((Date.now() - began) / 1000).toFixed()} s: ${many("open") + many("running")} alive, ` +
      `${many("stopped")} ended, ${many("archived")} archived; ${sessions.filter(parentOf).length} started by another`,
  )
  console.log(`rows that vibest ls gives: ${rows.length}`)
  for (const one of rows) console.log("  ", projectOf(one), "·", one.title, "·", one.state)
  const seen = (await here.json<{ data: Array<Listed> }>(here.work, ["ls", "--all", "--limit", "500"])).data
  console.log(`vibest ls --all on this computer gives ${seen.length}: ${seen.map((one) => one.title).join(", ")}`)

  const names = Object.fromEntries(sessions.map((one) => [one.title, key(one)]))
  names[LONG] = key(sessions.find((one) => one.sessionId === notes)!)
  const world = `${here.work}/world.json`
  const inOrder = Object.groupBy(rows, projectOf)
  const env = here.env()
  await Bun.write(
    world,
    JSON.stringify({
      env,
      late,
      names,
      titles: Object.fromEntries(sessions.map((one) => [key(one), one.title])),
      rows: Object.fromEntries(
        PROJECTS.map((name) => [`github.com/me/${name}`, (inOrder[`github.com/me/${name}`] ?? []).map(key)]),
      ),
      sessions: Object.fromEntries(
        sessions.map((one) => [
          key(one),
          { title: one.title, state: one.state, isAgent: parentOf(one) !== "", createdAt: one.createdAt },
        ]),
      ),
    }),
  )
  await Bun.$`mkdir -p ${out} && cp ${world} ${out}/world.json`
  await Bun.write(`${out}/ls.json`, JSON.stringify(sessions, null, 1))

  if (process.argv[2]) {
    const walk = Bun.spawn(["bash", `${import.meta.dir}/walks.sh`, process.argv[2], world], {
      stdio: ["ignore", "inherit", "inherit"],
    })
    process.exitCode = await walk.exited
    await Bun.$`cp ${here.vibestHome}/desktop/state.json ${out}/state-afterwards.json`.nothrow()
  }
} finally {
  for (const slot of [here, mini])
    await Bun.$`tail -n 200 ${slot.vibestHome}/vibestd.log > ${out}/${slot.name}-vibestd.log`.nothrow().quiet()
  model.stop(true)
  // First what goes to the second computer from here, then what it left there.
  await here.run(here.work, ["hc", "server", "stop"])
  await here.run(here.work, ["vibest", "server", "stop"])
  await Bun.$`xargs kill < ${here.work}/late.pids`.nothrow().quiet()
  await mini.run(mini.work, ["hc", "server", "stop"])
  await Bun.$`pkill -f "herdr-core serve"`.nothrow().quiet()
  await Bun.sleep(1000)
  for (const slot of [mini, here]) await slot.remove()
}
