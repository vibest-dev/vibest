import { type Slot } from "./slot.ts"

type Listed = { data: Array<{ sessionId: string; state: string; execution: { outcome: string | null } | null }> }

const ISSUES = {
  shop: [
    ["Ship login", "todo"],
    ["Fix checkout total", "in_progress"],
    ["Add search", "in_review"],
    ["Write release notes", "blocked"],
    ["Drop legacy API", "done"],
    ["Dark mode", "backlog"],
    ["Old payment idea", "canceled"],
  ],
  docs: [
    ["Getting started guide", "todo"],
    ["Review docs", "in_progress"],
  ],
} as const

const until = async (what: string, ok: () => Promise<boolean>, timeoutMs = 60_000) => {
  for (const deadline = Date.now() + timeoutMs; !(await ok()); await Bun.sleep(250))
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
}

const stoppedRootSession = async (slot: Slot, repo: string) => {
  const opened = await slot.vibest(repo, ["--harness", "pi", "--runtime", "hc", "--detach"], 90_000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened)?.[0]

  if (id === undefined) throw new Error(`vibest --detach printed no session id: ${opened}`)

  const session = async () => (await slot.json<Listed>(repo, ["ls", "--stopped"])).data.find((s) => s.sessionId === id)

  await until("the root session to be open", async () => (await session())?.state === "open", 90_000)
  await slot.vibest(repo, ["send", id, "--", "Say ok."])
  await until("the root session's reply", async () => (await session())?.execution?.outcome === "completed", 90_000)
  await slot.vibest(repo, ["stop", id])
  await until("the root session to stop", async () => (await session())?.state === "stopped")
}

export const seed = async (slot: Slot) => {
  await slot.make()
  const shop = await slot.fixtureRepository("shop", "# shop\nA small web shop.\n")
  const docs = await slot.fixtureRepository("docs", "# docs\nThe shop's user guide.\n")
  const model = await slot.liveModel()

  try {
    await slot.start()

    for (const [repo, issues] of [
      [shop, ISSUES.shop],
      [docs, ISSUES.docs],
    ] as const) {
      await slot.vibest(repo, ["project", "add"])

      for (const [title, status] of issues) await slot.vibest(repo, ["issue", "create", title, "--status", status])
    }

    await slot.vibest(docs, ["attention", "open", "Review docs", "--issue", "2"])
    await stoppedRootSession(slot, shop)
  } finally {
    await slot.stop()
    model.stop()
  }

  await slot.save()
}
