import fs from "node:fs/promises"
import path from "node:path"

import { Predicate } from "effect"

import { MACHINE_HEADER, PROJECT_HEADER, SESSION_HEADER } from "../../../packages/schema/src/headers.ts"
import type { Check } from "../check.ts"
import { ask } from "../fake-model.ts"
import { vibestdAs } from "../world-http.ts"
import { alive, expect, row, until } from "../world.ts"
import { local, setup, stopVibestd, type Setup } from "./machines.ts"

type Listed = { sessionId: string; state?: string }

type OnIssue = { sessionId: string; machine?: string }

const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  )

const slowStart = (held: string) =>
  `ctx.session.hook("start.before", (e) => e.prompt.includes("done-slow") ? Effect.sync(() => fs.appendFileSync(${JSON.stringify(held)}, "held\\n")).pipe(Effect.andThen(Effect.sleep("4 seconds"))) : Effect.void)`

const checks: ReadonlyArray<Check> = [
  {
    id: "M16-link",
    title:
      "the link to mb is cut while B's session.start.before plugin holds a new session: run --machine fails saying it may have happened on mb, A keeps no row of it, and after the link is back B has at most one session for it, whose first message arrives once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        const held = path.join(w.root, "slow-start.log")
        await s.bPlugin("slow-start", slowStart(held))
        await s.okA(["machine", "add", "mb", "b-host"])
        const running = w.viaEntry(["run", "--machine", "mb", "pi", "--", ask("slowlink")], { env: s.aEnv, asIs: true })
        await until("B's plugin holds the start", () => exists(held), 120_000)
        await s.cut()
        const ran = await running
        expect(
          ran.code !== 0 && ran.stderr.includes("it may have happened there"),
          `run --machine while the link was cut: ${ran.code} ${ran.stdout}${ran.stderr}`,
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
      "while mb is away: run --machine fails at once naming mb and nothing is written on A or B; send, read, interrupt, stop and archive of a session on mb fail naming mb; once mb is back a send arrives once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const id = await s.run("awayfirst")
        await until("the first notice", () => s!.notices(id, "awayfirst") === 1, 120_000)
        const sessionsOnB = s.bDb<{ n: number }>("SELECT count(*) AS n FROM session")?.n
        await s.cut()

        const ran = await w.viaEntry(["run", "--machine", "mb", "pi", "--", ask("awayrun")], {
          env: s.aEnv,
          asIs: true,
        })

        expect(ran.code !== 0 && ran.stderr.includes("mb"), `run --machine while mb is away: ${ran.code} ${ran.stderr}`)

        for (const args of [
          ["send", id, "--", ask("awaysend")],
          ["read", id],
          ["interrupt", id],
          ["stop", id],
          ["archive", id],
        ]) {
          const r = await s.onA(args)
          expect(r.code !== 0 && r.stderr.includes("mb"), `vibest ${args[0]} while mb is away: ${r.code} ${r.stderr}`)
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
        await s.okA(["send", id, "--", ask("backsend")])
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
      "vibest run --machine mb --issue 1 puts mb/<id> on A's I-1: A's issue get 1 and ls --issue 1 list it with machine mb, B starts it and its first message arrives once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        await s.okA(["issue", "create", "work on mb"])

        const printed = JSON.parse(
          await w.okViaEntry(["run", "--machine", "mb", "--issue", "1", "pi", "--", ask("issuerun")], {
            env: s.aEnv,
            asIs: true,
          }),
        ) as { sessionId: string; machine?: string }

        expect(printed.machine === "mb", `run --machine --issue printed ${JSON.stringify(printed)}`)

        const got = JSON.parse(await s.okA(["issue", "get", "1"])) as { sessions: Array<OnIssue> }
        const listed = (JSON.parse(await s.okA(["ls", "--issue", "1"])) as { data: Array<OnIssue> }).data

        expect(
          [got.sessions, listed].every((rows) =>
            rows.some((r) => r.sessionId === printed.sessionId && r.machine === "mb"),
          ),
          `issue get 1: ${JSON.stringify(got.sessions)}; ls --issue 1: ${JSON.stringify(listed)}`,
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
      "B refuses a run --machine at a commit of A it does not have: run fails naming the commit, nothing is written on A and B starts nothing",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        await fs.writeFile(path.join(w.repository, "local.txt"), "only on A\n")

        for (const argv of [
          ["git", "add", "."],
          ["git", "commit", "-q", "-m", "local"],
        ])
          expect((await w.run(w.repository, argv)).code === 0, argv.join(" "))
        const commit = (await w.run(w.repository, ["git", "rev-parse", "HEAD"])).stdout.trim()
        await s.refusedByB("mrefused", commit, "push it and fetch it there")
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M18",
    title:
      "with concurrency [{ max: 1 }] on B, a second run --machine waits on B for a slot; it still waits after B's vibestd restarts and A reconnects, starts once the first is archived from A, and its message arrives on A once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await fs.writeFile(path.join(s.bEnv.VIBEST_HOME, "vibest.json"), JSON.stringify({ concurrency: [{ max: 1 }] }))
        await until(
          "B's vibest doctor to report the limit",
          async () => /at most 1 live harness process/.test(await s!.okB(["doctor"])),
          30_000,
        )
        await s.okA(["machine", "add", "mb", "b-host"])
        const first = await s.run("quietslot")
        await until(
          "B's first execution completed",
          () =>
            s!.bDb<{ n: number }>(
              "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'succeeded'",
              local(first),
            )?.n === 1,
          120_000,
        )
        const second = await s.run("mqueued")

        const stateOnB = async () =>
          (JSON.parse(await s!.okB(["ls"])) as { data: Array<Listed> }).data.find((r) => r.sessionId === local(second))
            ?.state

        await until("the second waits for a slot on B", async () => (await stateOnB()) === "waiting", 30_000)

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

            return pid !== undefined && pid !== before && alive(pid) && (await s!.machineState()) === "connected"
          },
          60_000,
        )
        expect((await stateOnB()) === "waiting", `the second after B's restart: ${await stateOnB()}`)
        expect(!s.subs.asked("mqueued"), "the second started before a slot was free")
        await s.okA(["archive", first])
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
        await s.okA(["machine", "add", "mb", "b-host"])
        const id = await s.run("marchived")
        await until("the first notice", () => s!.notices(id, "marchived") === 1, 120_000)
        await s.cut()
        const away = await s.onA(["archive", id])
        expect(away.code !== 0 && away.stderr.includes("mb"), `archive while mb is away: ${away.code} ${away.stderr}`)

        const endedOnB = () =>
          s!.bDb<{ ended: number | null }>("SELECT ended_at AS ended FROM session WHERE id = ?", local(id))

        expect(endedOnB()?.ended === null, `B's session after the refused archive: ${JSON.stringify(endedOnB())}`)
        await s.reconnect()
        await s.okA(["archive", id])
        await until("B archived it", () => (endedOnB()?.ended ?? null) !== null, 60_000)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M20",
    title:
      "vibest handoff mb/<id> --machine local is refused with a non-zero exit saying a handoff to another machine is not supported yet, and mb's process keeps running",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const id = await s.run("mhandoff")
        await until("the first notice", () => s!.notices(id, "mhandoff") === 1, 120_000)
        await until(
          "B's process runs",
          () =>
            s!.bDb<{ n: number }>(
              "SELECT count(*) AS n FROM process WHERE session_id = ? AND ended_at IS NULL",
              local(id),
            )?.n === 1,
          30_000,
        )
        const refused = await s.onA(["handoff", id, "--machine", "local"])
        expect(
          refused.code !== 0 &&
            `${refused.stdout}${refused.stderr}`.includes("a handoff to another machine is not supported yet"),
          `handoff --machine local answered ${refused.code}: ${refused.stdout}${refused.stderr}`,
        )

        const running = s.bDb<{ n: number }>(
          "SELECT count(*) AS n FROM process WHERE session_id = ? AND ended_at IS NULL",
          local(id),
        )?.n

        expect(running === 1, `${running} live processes on mb after the refused handoff`)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M22",
    title:
      "every call goes to mb with the vibest-machine header and B answers it under its own rules: the user on A reads B's issues, attention queue and project, answers the item a session on mb opened, marks that session seen and reads its events; a session on A is refused answering it there",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        await s.okB(["issue", "create", "fix the login on mb"])
        const id = await s.run("asksattn")

        const asked = () =>
          s!.bDb<{ n: number }>(
            "SELECT count(*) AS n FROM attention WHERE session_id = ? AND summary LIKE ?",
            local(id),
            "%pick a or b%",
          )?.n ?? 0

        await until("the session on mb opens its attention item", () => asked() === 1, 120_000)

        const project = s.bDb<{ projectId: string }>(
          "SELECT project_id AS projectId FROM session WHERE id = ?",
          local(id),
        )!.projectId

        const user = { [PROJECT_HEADER]: project, [MACHINE_HEADER]: "mb" }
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
        const entry = (await w.entryOf(w.repository))!
        const aProject = row<{ p: string }>(w, "SELECT project_id AS p FROM session WHERE id = ?", entry)!.p

        const asSession = {
          [SESSION_HEADER]: entry,
          [PROJECT_HEADER]: aProject,
          [MACHINE_HEADER]: "mb",
        }

        const resolve = "/api/attention/resolve"

        const refused = await vibestdAs(w, asSession, "POST", resolve, {
          attentionId: item!.attentionId,
          message: "from a session",
        })

        expect(
          refused.status === 403 && shown(refused).includes("only the user answers an item with a message"),
          `attention.resolve with a message by a session on A: ${shown(refused)}`,
        )
        const replied = await vibestdAs(w, user, "POST", resolve, { attentionId: item!.attentionId, message: "pick a" })
        expect(replied.status === 200, `attention.resolve with a message by the user: ${shown(replied)}`)

        const delivered = () =>
          s!.bDb<{ n: number }>(
            "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND text LIKE ?",
            local(id),
            "%pick a%",
          )?.n ?? 0

        await until("the reply reaches the session on mb", () => delivered() === 1, 60_000)

        const seen = await vibestdAs(w, user, "POST", `/api/session/${encodeURIComponent(id)}/seen`, {
          finishedTurns: Date.now(),
        })

        expect(seen.status === 204, `session.seen: ${shown(seen)}`)

        const log = await vibestdAs(w, user, "GET", `/api/experimental/session/${encodeURIComponent(id)}/log`)
        const first = (log.body as { data?: Array<{ type?: string }> } | undefined)?.data?.[0]

        expect(log.status === 200 && Predicate.isString(first?.type), `experimental.session.log: ${shown(log)}`)
      } finally {
        await s?.stop()
      }
    },
  },
]

export default checks
