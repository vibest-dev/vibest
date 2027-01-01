import fs from "node:fs/promises"
import path from "node:path"

import { ENVIRONMENT_ID_HEADER, PROJECT_HEADER } from "@vibest/schema/headers"
import { Predicate } from "effect"

import type { Check } from "../check.ts"
import { ask } from "../fake-model.ts"
import { vibestdAs } from "../world-http.ts"
import { alive, binary, expect, row, until } from "../world.ts"
import { setup, stopVibestd, unavailableEnvironment, type Setup } from "./machines.ts"

type Listed = { sessionId: string; state?: string }

type OnIssue = { sessionId: string; environmentId: string }

const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  )

const slowStart = (held: string) =>
  `ctx.session.hook("start.before", (e) => e.prompt.includes("done-slow") ? Effect.sync(() => fs.appendFileSync(${JSON.stringify(held)}, "held\\n")).pipe(Effect.andThen(Effect.sleep("4 seconds"))) : Effect.void)`

const checks: ReadonlyArray<Check> = [
  {
    id: "M3",
    title:
      "two A's on one B: B records two peers; a person at the second A lists the agent the first A started on B, reads its reply, messages it and stops it; an agent's session at the second A gets SessionNotFound for it",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        const id8 = await s.run("m3")
        await until("the message on A", () => s!.notices(id8, "m3") === 1, 120_000)
        const a2 = { ...s.aEnv, VIBEST_HOME: path.join(w.root, "a2") }
        await fs.mkdir(a2.VIBEST_HOME, { recursive: true })
        const added = await w.run(w.repository, [binary, "environment", "add", "mb", "b-host"], { env: a2 })
        expect(added.code === 0, `second A environment add: ${added.stderr}`)
        const remotes = s.bDb<{ n: number }>("SELECT count(*) AS n FROM environment WHERE calls_me IS NOT NULL")?.n
        expect(remotes === 2, `B's remote rows: ${remotes}`)
        const outside = await fs.mkdtemp(path.join(w.root, "m3-outside-"))
        const onB = ["--environment", s.bId]

        const asPerson = async (...args: ReadonlyArray<string>) => {
          const r = await w.run(outside, [binary, ...args], { env: a2 })
          expect(r.code === 0, `second A: vibest ${args.join(" ")} exited ${r.code}: ${r.stderr}${r.stdout}`)

          return r.stdout
        }

        const replied = (marker: string) =>
          until(
            `the reply done-${marker} at the second A`,
            async () =>
              (
                JSON.parse(await asPerson("result", id8, ...onB)) as { reply?: { text?: string | null } | null }
              ).reply?.text?.includes(`done-${marker}`) === true,
            120_000,
          )

        const lists = async (...args: ReadonlyArray<string>) =>
          (
            JSON.parse(await asPerson("ls", ...args)) as { data: Array<{ sessionId: string; environmentId: string }> }
          ).data.some((each) => each.sessionId === id8 && each.environmentId === s!.bId)

        expect(await lists(...onB), "a person's ls of B at the second A leaves the agent out")
        expect(!(await lists()), "a person's ls of the second A itself lists the agent on B")
        await replied("m3")
        await asPerson("read", id8, ...onB)
        await asPerson("send", id8, ...onB, "--", ask("m3again"))
        await replied("m3again")

        await w.startEntry({
          harness: "pi",
          runtime: "hc",
          env: { PI_CODING_AGENT_DIR: a2.PI_CODING_AGENT_DIR, VIBEST_HOME: a2.VIBEST_HOME },
          extra: ["--runtime", "hc"],
          name: "a2-main",
          hc: { run: s.hcA },
        })

        const asAgent = await w.viaEntry(["result", id8, ...onB], { env: a2, asIs: true })
        expect(
          asAgent.code !== 0 && asAgent.stdout.includes("SessionNotFound"),
          `an agent's result at the second A: ${asAgent.code} ${asAgent.stdout}`,
        )

        await asPerson("stop", id8, ...onB)

        const running = s.bDb<{ n: number }>(
          "SELECT count(*) AS n FROM process WHERE session_id = ? AND ended_at IS NULL",
          id8,
        )?.n

        expect(running === 0, `${running} processes of ${id8} run on B after the stop at the second A`)
        await stopVibestd(a2.VIBEST_HOME)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M16-link",
    title:
      "the link to mb is cut while B's session.start.before plugin holds a new session: run --environment fails saying it may have happened on mb, A keeps no row of it, and after the link is back B has at most one session for it, whose first message arrives once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        const held = path.join(w.root, "slow-start.log")
        await s.bPlugin("slow-start", slowStart(held))
        await s.okA(["environment", "add", "mb", "b-host"])

        const running = w.viaEntry(["run", "--environment", s.bId, "--harness", "pi", "--", ask("slowlink")], {
          env: s.aEnv,
          asIs: true,
        })

        await until("B's plugin holds the start", () => exists(held), 120_000)
        await s.cut()
        const ran = await running
        expect(
          ran.code !== 0 && ran.stderr.includes("it may have happened there"),
          `run --environment while the link was cut: ${ran.code} ${ran.stdout}${ran.stderr}`,
        )
        const onA = row<{ n: number }>(w, "SELECT count(*) AS n FROM inbox WHERE text LIKE ?", "%done-slowlink%")?.n
        expect(onA === 0, `A wrote ${onA} inputs for the run`)
        await s.reconnect()

        const onB = () =>
          s!.bDb<{ id: string }>("SELECT recipient_session_id AS id FROM inbox WHERE text LIKE ?", "%done-slowlink%")

        await Bun.sleep(5_000)
        const started = onB() ?? undefined

        if (started !== undefined)
          await until("the first notice", () => s!.notices(started.id, "slowlink") === 1, 120_000)
        await Bun.sleep(2_000)
        const count = s.bDb<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE text LIKE ?", "%done-slowlink%")?.n
        expect(
          (count ?? 0) <= 1 && (started === undefined || s.notices(started.id, "slowlink") === 1),
          `${count} sessions for the run on B or a repeated notice`,
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M16-away",
    title:
      "while mb is away: run --environment fails at once naming mb and nothing is written on A or B; send, read, interrupt, stop and archive of a session on mb fail naming mb; once mb is back a send arrives once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        const id = await s.run("awayfirst")
        await until("the first notice", () => s!.notices(id, "awayfirst") === 1, 120_000)
        const sessionsOnB = s.bDb<{ n: number }>("SELECT count(*) AS n FROM session")?.n
        await s.cut()

        const ran = await w.viaEntry(["run", "--environment", s.bId, "--harness", "pi", "--", ask("awayrun")], {
          env: s.aEnv,
          asIs: true,
        })

        expect(
          ran.code !== 0 && unavailableEnvironment(ran.stderr, "mb"),
          `run --environment while mb is away: ${ran.code} ${ran.stderr}`,
        )

        for (const args of [
          ["send", id, "--environment", s.bId, "--", ask("awaysend")],
          ["read", id, "--environment", s.bId],
          ["interrupt", id, "--environment", s.bId],
          ["stop", id, "--environment", s.bId],
          ["archive", id, "--environment", s.bId],
        ]) {
          const r = await s.onA(args)
          expect(
            r.code !== 0 && unavailableEnvironment(r.stderr, "mb"),
            `vibest ${args[0]} while mb is away: ${r.code} ${r.stderr}`,
          )
        }

        const written = row<{ n: number }>(
          w,
          "SELECT count(*) AS n FROM inbox WHERE text LIKE ? OR text LIKE ?",
          "%done-awayrun%",
          "%done-awaysend%",
        )?.n

        expect(written === 0, `A wrote ${written} inputs while mb was away`)
        await s.reconnect()
        await Bun.sleep(2_000)
        const after = s.bDb<{ n: number }>("SELECT count(*) AS n FROM session")?.n
        expect(after === sessionsOnB, `B has ${after} sessions, had ${sessionsOnB}`)
        await s.okA(["send", id, "--environment", s.bId, "--", ask("backsend")])
        await until("the send's notice", () => s!.notices(id, "backsend") === 1, 120_000)
        await Bun.sleep(2_000)
        expect(
          s.notices(id, "backsend") === 1 && s.notices(id, "awaysend") === 0,
          "a repeated notice or one for a refused send",
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M16-issue",
    title:
      "vibest run --environment <uuid> --issue 1 puts B's session reference on A's I-1: A's issue get 1 lists it with B's environment id, B starts it and its first message arrives once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        await s.okA(["issue", "create", "work on mb"])

        const printed = JSON.parse(
          await w.okViaEntry(
            ["run", "--environment", s.bId, "--issue", "1", "--harness", "pi", "--", ask("issuerun")],
            {
              env: s.aEnv,
              asIs: true,
            },
          ),
        ) as { sessionId: string; environmentId: string }

        expect(printed.environmentId === s.bId, `run --environment --issue printed ${JSON.stringify(printed)}`)

        const got = JSON.parse(await s.okA(["issue", "get", "1"])) as { sessions: Array<OnIssue> }

        expect(
          got.sessions.some((r) => r.sessionId === printed.sessionId && r.environmentId === printed.environmentId),
          `issue get 1: ${JSON.stringify(got.sessions)}`,
        )
        await until("B has the session", () => s!.copiesOnB(printed.sessionId) === 1, 60_000)
        await until("the first notice", () => s!.notices(printed.sessionId, "issuerun") === 1, 120_000)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M17",
    title:
      "B refuses a run --environment at a commit of A it does not have: run fails naming the commit, nothing is written on A and B starts nothing",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        await fs.writeFile(path.join(w.repository, "local.txt"), "only on A\n")

        for (const argv of [
          ["git", "add", "."],
          ["git", "commit", "-q", "-m", "local"],
        ])
          expect((await w.run(w.repository, argv)).code === 0, argv.join(" "))
        const commit = (await w.run(w.repository, ["git", "rev-parse", "HEAD"])).stdout.trim()
        await s.refusedByB(
          "mrefused",
          "NoCommit:",
          "mb's checkout ",
          `does not have ${commit}`,
          "Next: Push it, run git -C ",
          " fetch on mb, then run it again; no session was started.",
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M18",
    title:
      "with concurrency [{ max: 1 }] on B, a second run --environment waits on B for a slot; it still waits after B's vibestd restarts and A reconnects, starts once the first is archived from A, and its message arrives on A once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await fs.writeFile(path.join(s.bEnv.VIBEST_HOME, "vibest.json"), JSON.stringify({ concurrency: [{ max: 1 }] }))
        await until(
          "B's vibest doctor to report the limit",
          async () => /at most 1 live harness process /.test((await s!.onB(["doctor"])).stdout),
          30_000,
        )
        await s.okA(["environment", "add", "mb", "b-host"])
        const first = await s.run("quietslot")
        await until(
          "B's first execution completed",
          () =>
            s!.bDb<{ n: number }>(
              "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'",
              first,
            )?.n === 1,
          120_000,
        )
        const second = await s.run("mqueued")

        const stateOnB = async () =>
          (JSON.parse(await s!.okB(["ls"])) as { data: Array<Listed> }).data.find((r) => r.sessionId === second)?.state

        await until("the second waits for a slot on B", async () => (await stateOnB()) === "queued", 30_000)

        const pidOfB = async () =>
          (
            JSON.parse(
              (await fs.readFile(path.join(s!.bEnv.VIBEST_HOME, "vibestd.json"), "utf8").catch(() => "")) || "{}",
            ) as {
              pid?: number
            }
          ).pid

        const before = await pidOfB()
        await stopVibestd(s.bEnv.VIBEST_HOME)
        await until(
          "B's vibestd back and mb connected",
          async () => {
            const pid = await pidOfB()

            return pid !== undefined && pid !== before && alive(pid) && (await s!.environmentState()) === "connected"
          },
          60_000,
        )
        expect((await stateOnB()) === "queued", `the second after B's restart: ${await stateOnB()}`)
        expect(!s.subs.asked("mqueued"), "the second started before a slot was free")
        await s.okA(["archive", first, "--environment", s.bId])
        await until("the second's notice", () => s!.notices(second, "mqueued") === 1, 120_000)
        await Bun.sleep(2_000)
        expect(s.notices(second, "mqueued") === 1, "the second's notice repeated")
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M19",
    title:
      "vibest archive of a session on mb while mb is not connected fails naming mb and the session stays on B; once mb is back the archive ends it on B",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        const id = await s.run("marchived")
        await until("the first notice", () => s!.notices(id, "marchived") === 1, 120_000)
        await s.cut()
        const away = await s.onA(["archive", id, "--environment", s.bId])
        expect(
          away.code !== 0 && unavailableEnvironment(away.stderr, "mb"),
          `archive while mb is away: ${away.code} ${away.stderr}`,
        )

        const endedOnB = () =>
          s!.bDb<{ ended: number | null }>("SELECT ended_at AS ended FROM session WHERE id = ?", id)

        expect(endedOnB()?.ended === null, `B's session after the refused archive: ${JSON.stringify(endedOnB())}`)
        await s.reconnect()
        await s.okA(["archive", id, "--environment", s.bId])
        await until("B archived it", () => (endedOnB()?.ended ?? null) !== null, 60_000)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M20",
    title:
      "vibest handoff <id> --environment local fails with EnvironmentNotFound (no saved environment has that name); asking B for the same harness is refused there and its process keeps running",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        const id = await s.run("mhandoff")
        await until("the first notice", () => s!.notices(id, "mhandoff") === 1, 120_000)

        const running = () =>
          s!.bDb<{ processId: number }>(
            "SELECT min(id) AS processId FROM process WHERE session_id = ? AND ended_at IS NULL HAVING count(*) = 1",
            id,
          )?.processId

        await until("B's process runs", () => running() !== undefined, 30_000)
        const before = running()
        const refused = await s.onA(["handoff", id, "--environment", "local"])
        expect(
          refused.code === 1 && refused.stderr.includes('EnvironmentNotFound: unknown environment "local"'),
          `handoff --environment local answered ${refused.code}: ${refused.stdout}${refused.stderr}`,
        )

        const same = await s.onA(["handoff", id, "--environment", s.bId, "--harness", "pi"])
        expect(same.code !== 0 && same.stderr.includes(`${id} already runs on pi`), same.stderr)

        const after = running()
        expect(before !== undefined && after === before, `B's live process changed from ${before} to ${after}`)
        const onA = row<{ n: number }>(w, "SELECT count(*) AS n FROM session WHERE id = ?", id)?.n
        expect(onA === 0 && s.copiesOnB(id) === 1, `B no longer exclusively owns ${id}`)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M22",
    title:
      "every call goes to mb with the vibest-environment-id header and B answers it under its own rules: the user on A reads B's issues, attention queue and project, answers the item a session on mb opened and reads its events",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        await s.okB(["issue", "create", "fix the login on mb"])
        const id = await s.run("asksattn")

        const asked = () =>
          s!.bDb<{ n: number }>(
            "SELECT count(*) AS n FROM attention WHERE session_id = ? AND summary LIKE ?",
            id,
            "%pick a or b%",
          )?.n ?? 0

        await until("the session on mb opens its attention item", () => asked() === 1, 120_000)

        const project = s.bDb<{ projectId: string }>(
          "SELECT project_id AS projectId FROM session WHERE id = ?",
          id,
        )!.projectId

        const user = { [PROJECT_HEADER]: project, [ENVIRONMENT_ID_HEADER]: s.bId }
        const shown = (reply: { status: number; body: unknown }) => `${reply.status} ${JSON.stringify(reply.body)}`
        const issues = await vibestdAs(w, user, "GET", "/api/issue")
        expect(issues.status === 200 && shown(issues).includes("fix the login on mb"), `issue.list: ${shown(issues)}`)
        const info = await vibestdAs(w, user, "GET", "/api/project/current")
        expect(info.status === 200 && shown(info).includes(project), `project.current: ${shown(info)}`)
        const listed = await vibestdAs(w, user, "GET", "/api/attention")

        const item = (listed.body as { data?: Array<{ attentionId: string; sessionId: string | null }> }).data?.find(
          (each) => JSON.stringify(each).includes("pick a or b"),
        )

        expect(item !== undefined && item.sessionId === id, `attention.list: ${shown(listed)}`)
        const resolve = "/api/attention/resolve"

        const replied = await vibestdAs(w, user, "POST", resolve, { attentionId: item!.attentionId, message: "pick a" })
        expect(replied.status === 200, `attention.resolve with a message by the user: ${shown(replied)}`)

        const delivered = () =>
          s!.bDb<{ n: number }>(
            "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND text LIKE ?",
            id,
            "%pick a%",
          )?.n ?? 0

        await until("the reply reaches the session on mb", () => delivered() === 1, 60_000)

        const log = await vibestdAs(w, user, "GET", `/api/experimental/session/${encodeURIComponent(id)}/log`)
        const first = (log.body as { data?: Array<{ type?: string }> } | undefined)?.data?.[0]

        expect(log.status === 200 && Predicate.isString(first?.type), `experimental.session.log: ${shown(log)}`)
      } finally {
        await s?.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
