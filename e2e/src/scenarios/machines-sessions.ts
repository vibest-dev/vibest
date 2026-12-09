import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { ask } from "../fake-model.ts"
import { alive, expect, row, until } from "../world.ts"
import { sshChildren } from "./fake-ssh.ts"
import { setup, stopVibestd, type Setup } from "./machines.ts"

type Listed = { id: string; state?: string }

type OnIssue = { id: string; machine?: string; issues: Array<string> }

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
      "the link to mb is cut while B's session.start.before plugin holds a new session: run --machine still prints the shared id with a note that mb did not take it yet, A's ls shows it waiting for machine, and after the link is back B has exactly one session with that id, whose first message and a later send each arrive once",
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
        expect(ran.code === 0, `run --machine while the link was cut: ${ran.code} ${ran.stdout}`)
        const printed = JSON.parse(ran.stdout) as { id: string; machine?: string; notes?: Array<string> }
        expect(
          printed.machine === "mb" && printed.notes?.some((n) => n.includes("mb did not take it yet")) === true,
          `run --machine printed ${ran.stdout}`,
        )
        const waiting = await s.listedOnA(printed.id)
        expect(
          waiting.length === 1 && waiting[0]!.state === "waiting for machine",
          `A's ls while mb is away: ${JSON.stringify(waiting)}`,
        )
        await s.reconnect()
        await until("B has the session", () => s!.copiesOnB(printed.id) === 1, 60_000)
        await until("the first notice", () => s!.notices(printed.id, "slowlink") === 1, 120_000)
        await s.okA(["send", printed.id, "--", ask("slowsend")])
        await until("the sent message's notice", () => s!.notices(printed.id, "slowsend") === 1, 120_000)
        await Bun.sleep(2_000)
        expect(
          s.copiesOnB(printed.id) === 1 &&
            s.notices(printed.id, "slowlink") === 1 &&
            s.notices(printed.id, "slowsend") === 1,
          "a second session or a repeated notice",
        )
        const listed = await s.listedOnA(printed.id)
        expect(
          listed.length === 1 && listed[0]!.state !== "waiting for machine",
          `A's ls after mb confirmed: ${JSON.stringify(listed)}`,
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M16-away",
    title:
      "work sent while mb is away waits: run --machine answers with the id and a note, A's ls shows it waiting for machine, a send to it is accepted with a note that it is held for mb and A's ls counts it as held, peek, interrupt and stop fail at once naming mb; once mb is back B has the session once and the first message and the send each arrive once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        await s.cut()

        const ran = await w.viaEntry(["run", "--machine", "mb", "pi", "--", ask("awayrun")], {
          env: s.aEnv,
          asIs: true,
        })

        expect(ran.code === 0, `run --machine while mb is away: ${ran.code} ${ran.stdout}${ran.stderr}`)

        const printed = JSON.parse(ran.stdout) as { id: string; machine?: string; notes?: Array<string> }
        expect(
          printed.machine === "mb" && printed.notes?.some((n) => n.includes("mb did not take it yet")) === true,
          `run --machine printed ${ran.stdout}`,
        )
        const waiting = await s.listedOnA(printed.id)
        expect(
          waiting.length === 1 && waiting[0]!.state === "waiting for machine",
          `A's ls while mb is away: ${JSON.stringify(waiting)}`,
        )
        const held = JSON.parse(await s.okA(["send", printed.id, "--", ask("awaysend")])) as { notes?: Array<string> }
        expect(
          held.notes?.some((n) => n.includes("held for mb")) === true,
          `send while mb is away printed ${JSON.stringify(held)}`,
        )
        const counted = await s.listedOnA(printed.id)
        expect(counted[0]?.held === 1, `A's ls counts the held send: ${JSON.stringify(counted)}`)

        for (const args of [
          ["peek", printed.id],
          ["interrupt", printed.id],
          ["stop", printed.id],
        ]) {
          const r = await s.onA(args)
          expect(r.code !== 0 && r.stderr.includes("mb"), `vibest ${args[0]} while mb is away: ${r.code} ${r.stderr}`)
        }

        expect(s.copiesOnB(printed.id) === 0, "B has the session while it was away")
        await s.reconnect()
        await until("B has the session", () => s!.copiesOnB(printed.id) === 1, 60_000)
        await until("the first notice", () => s!.notices(printed.id, "awayrun") === 1, 120_000)
        await until("the held send's notice", () => s!.notices(printed.id, "awaysend") === 1, 120_000)
        await Bun.sleep(2_000)
        expect(
          s.copiesOnB(printed.id) === 1 &&
            s.notices(printed.id, "awayrun") === 1 &&
            s.notices(printed.id, "awaysend") === 1,
          "a second session or a repeated notice",
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M16-issue",
    title:
      "vibest run --machine mb --issue 1 puts the session on A's I-1: A's issue get 1 and ls --issue 1 list it with machine mb, B starts it under the same id and its first message arrives once",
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
        ) as { id: string; machine?: string }

        expect(printed.machine === "mb", `run --machine --issue printed ${JSON.stringify(printed)}`)

        const got = JSON.parse(await s.okA(["issue", "get", "1"])) as { sessions: Array<OnIssue> }
        const listed = (JSON.parse(await s.okA(["ls", "--issue", "1"])) as { data: Array<OnIssue> }).data

        expect(
          [got.sessions, listed].every((rows) =>
            rows.some((r) => r.id === printed.id && r.machine === "mb" && r.issues.includes("I-1")),
          ),
          `issue get 1: ${JSON.stringify(got.sessions)}; ls --issue 1: ${JSON.stringify(listed)}`,
        )
        await until("B has the session", () => s!.copiesOnB(printed.id) === 1, 60_000)
        await until("the first notice", () => s!.notices(printed.id, "issuerun") === 1, 120_000)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M16-restart",
    title:
      "A's vibestd stops while B's session.start.before plugin holds a new session: once A is started again the run prints the shared id, B has exactly one session with that id, and its first message and a later send each arrive once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        const held = path.join(w.root, "slow-start.log")
        await s.bPlugin("slow-start", slowStart(held))
        await s.okA(["machine", "add", "mb", "b-host"])

        const running = w.viaEntry(["run", "--machine", "mb", "pi", "--", ask("slowrestart")], {
          env: s.aEnv,
          asIs: true,
        })

        await until("B's plugin holds the start", () => exists(held), 120_000)
        await w.stopServer()
        await s.okA(["server", "start"])
        const ran = await running
        expect(ran.code === 0, `run --machine across A's restart: ${ran.code} ${ran.stdout}`)
        const id = (JSON.parse(ran.stdout) as { id: string }).id
        await until("B has the session", () => s!.copiesOnB(id) === 1, 60_000)
        await until("the first notice", () => s!.notices(id, "slowrestart") === 1, 120_000)
        await s.okA(["send", id, "--", ask("slowsendtwo")])
        await until("the sent message's notice", () => s!.notices(id, "slowsendtwo") === 1, 120_000)
        await Bun.sleep(2_000)
        const onA = row<{ n: number }>(w, "SELECT count(*) AS n FROM session WHERE machine = 'mb'")?.n
        expect(
          onA === 1 &&
            s.copiesOnB(id) === 1 &&
            s.notices(id, "slowrestart") === 1 &&
            s.notices(id, "slowsendtwo") === 1,
          `${onA} sessions on A for mb, a second session on B or a repeated notice`,
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M17",
    title:
      "B refuses a run --machine at a commit of A it does not have: run exits 0 with the id and a note naming the commit, A's entry session gets one notice with the reason, A's ls shows the session as refused, and B starts nothing",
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
              "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'",
              first,
            )?.n === 1,
          120_000,
        )
        const second = await s.run("mqueued")

        const stateOnB = async () =>
          (JSON.parse(await s!.okB(["ls"])) as { data: Array<Listed> }).data.find((r) => r.id === second)?.state

        await until("the second waits for a slot on B", async () => (await stateOnB()) === "waiting for a slot", 30_000)

        const pidOfB = async () =>
          (
            JSON.parse(
              (await fs.readFile(path.join(s!.bEnv.VIBEST_HOME, "vibestd.pid"), "utf8").catch(() => "")) || "{}",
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
        expect((await stateOnB()) === "waiting for a slot", `the second after B's restart: ${await stateOnB()}`)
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
      "vibest archive of a session on mb while mb is not connected archives it on A at once; B's copy stays until mb is back and is archived then",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const id = await s.run("marchived")
        await until("the first notice", () => s!.notices(id, "marchived") === 1, 120_000)
        await s.cut()
        await s.okA(["archive", id])
        const endedOnA = row<{ ended: number | null }>(w, "SELECT ended_at AS ended FROM session WHERE id = ?", id)
        expect(endedOnA?.ended !== null && endedOnA !== undefined, `A's row after archive: ${JSON.stringify(endedOnA)}`)

        const endedOnB = () =>
          s!.bDb<{ ended: number | null }>("SELECT ended_at AS ended FROM session WHERE id = ?", id)

        expect(endedOnB()?.ended === null, `B archived its copy while away: ${JSON.stringify(endedOnB())}`)
        await s.reconnect()
        await until("B archived its copy", () => (endedOnB()?.ended ?? null) !== null, 60_000)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M2-rejected",
    title:
      "two sends held while mb is away; on reconnection mb answers that the first's session was archived there: its sender gets one notice naming it, and the second arrives on mb once with no further connection",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const gone = await s.run("mgone")
        const kept = await s.run("mkept")
        await until(
          "both first notices",
          () => s!.notices(gone, "mgone") === 1 && s!.notices(kept, "mkept") === 1,
          120_000,
        )
        await s.cut()

        for (const [id, marker] of [
          [gone, "mgonelate"],
          [kept, "mkeptlate"],
        ] as const) {
          const sent = await w.okViaEntry(["send", id, "--", ask(marker)], { env: s.aEnv, asIs: true })
          expect(sent.includes("held for mb"), `send to ${id} while mb is away: ${sent}`)
        }

        const heldOnA = () =>
          row<{ n: number }>(w, "SELECT count(*) AS n FROM outbox WHERE acked_at IS NULL AND session_id = recipient")?.n

        expect(heldOnA() === 2, `A holds ${heldOnA()} sends`)
        await s.okB(["archive", gone])
        await s.reconnect()
        const connection = await sshChildren(w.root)

        const told = () =>
          row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM inbox WHERE content LIKE ? AND content LIKE ?",
            `%A message to ${gone} on mb was not delivered: ${gone} was archived%`,
            "%done-mgonelate%",
          )?.n ?? 0

        await until("the sender told the first send was not delivered", () => told() === 1, 60_000)
        await until("the second send answered from mb", () => s!.notices(kept, "mkeptlate") === 1, 120_000)
        await Bun.sleep(2_000)

        const onB = (id: string, marker: string) =>
          s!.bDb<{ n: number }>(
            "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND content LIKE ?",
            id,
            `%done-${marker}%`,
          )?.n

        const undelivered =
          row<{ n: number }>(w, "SELECT count(*) AS n FROM inbox WHERE content LIKE ?", "%was not delivered%")?.n ?? 0

        expect(
          told() === 1 && undelivered === 1 && s.notices(kept, "mkeptlate") === 1,
          `notices: ${told()} for the archived target, ${undelivered} undelivered in all, ${s.notices(kept, "mkeptlate")} answers`,
        )
        expect(
          onB(kept, "mkeptlate") === 1 && onB(gone, "mgonelate") === 0,
          `mb's inbox: ${onB(kept, "mkeptlate")} second, ${onB(gone, "mgonelate")} first`,
        )
        expect(heldOnA() === 0, `A still holds ${heldOnA()} sends`)
        const now = await sshChildren(w.root)
        expect(
          now.length === connection.length && now.every((pid) => connection.includes(pid)),
          `mb's connection changed: ${connection.join(",")} then ${now.join(",")}`,
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M20",
    title:
      "vibest handoff <id> --machine local for a session on mb is refused with a non-zero exit saying a handoff to another machine is not supported yet; A still records it on mb and mb's process keeps running",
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
            s!.bDb<{ n: number }>("SELECT count(*) AS n FROM process WHERE session_id = ? AND ended_at IS NULL", id)
              ?.n === 1,
          30_000,
        )
        const refused = await s.onA(["handoff", id, "--machine", "local"])
        expect(
          refused.code !== 0 &&
            `${refused.stdout}${refused.stderr}`.includes("a handoff to another machine is not supported yet"),
          `handoff --machine local answered ${refused.code}: ${refused.stdout}${refused.stderr}`,
        )

        const here = row<{ machine: string }>(w, "SELECT machine FROM session WHERE id = ?", id)
        expect(here?.machine === "mb", `A's row after the refused handoff: ${JSON.stringify(here)}`)

        const running = s.bDb<{ n: number }>(
          "SELECT count(*) AS n FROM process WHERE session_id = ? AND ended_at IS NULL",
          id,
        )?.n

        expect(running === 1, `${running} live processes on mb after the refused handoff`)
      } finally {
        await s?.stop()
      }
    },
  },
]

export default checks
