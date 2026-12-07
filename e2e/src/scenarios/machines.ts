import fs from "node:fs/promises"
import path from "node:path"

import { Predicate } from "effect"

import { commandOf } from "../../../tools/reap.ts"
import type { Check } from "../check.ts"
import { ask, delegatingModel, type Message, piDir, sendOrReply, text, toolCall } from "../fake-model.ts"
import { type HarnessInfo } from "../harness-info.ts"
import { alive, binary, dbAt, expect, fail, needs, row, until, vibestdWatchEvents, type World } from "../world.ts"
import { configurePlugins } from "../world/plugins.ts"

type Machine = { name: string; id: string; state: string; reason?: string }

type Listed = {
  id: string
  state?: string
  machine?: string
  runtime?: string
  terminal?: { runtime: string; machine?: string; target: { address?: string; socket?: string } } | null
}

type HcMachine = { id: string; name: string; session?: string | null }

type MachineLoad = {
  sampledAt: number
  cpu: { count: number; utilization: number | null }
  memory: { total: number; available: number }
  executions: { working: number }
}

const plausible = (load: MachineLoad | undefined) =>
  load !== undefined &&
  Math.abs(Date.now() - load.sampledAt) < 60_000 &&
  Number.isInteger(load.cpu.count) &&
  load.cpu.count >= 1 &&
  (load.cpu.utilization === null || (load.cpu.utilization >= 0 && load.cpu.utilization <= 1)) &&
  load.memory.total > 0 &&
  load.memory.available >= 0 &&
  load.memory.available <= load.memory.total &&
  Number.isInteger(load.executions.working) &&
  load.executions.working >= 0

type MachineView = {
  runtimes?: Array<{ kind: string; status: string; here: { visible: boolean; as?: string; note?: string } }>
}

export const sh = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

export const fakeSsh = (root: string, exports: string, empty: string) =>
  [
    "#!/bin/sh",
    `[ "$1" = -G ] && { [ "$3" = gh-shop ] && echo "hostname Example.com" || echo "hostname $3"; exit 0; }`,
    `printf '%s\\n' "$*" >> ${sh(path.join(root, "ssh.log"))}`,
    `echo $$ >> ${sh(path.join(root, "ssh.pids"))}`,
    `[ -e ${sh(path.join(root, "down"))} ] && { echo "ssh: connect to host b-host port 22: Connection refused" >&2; exit 255; }`,
    "host=",
    "while [ $# -gt 0 ]; do",
    '  case "$1" in',
    "    -O) exit 0;;",
    "    -[bcDEeFIiJLlmopQRSWw]) shift 2;;",
    "    -[bcDEeFIiJLlmopQRSWw]*) shift;;",
    '    --) shift; [ -z "$host" ] && { host=$1; shift; }; break;;',
    "    -*) shift;;",
    '    *) [ -n "$host" ] && break; host=$1; shift;;',
    "  esac",
    "done",
    'command="$*"',
    'case "$host" in',
    `  *refused-host*) echo "ssh: connect to host refused-host port 22: Connection refused" >&2; exit 255;;`,
    `  *bare-host*) exec env -i HOME=${sh(empty)} PATH=/usr/bin:/bin sh -c "$command";;`,
    `  *self-host*) exec sh -c "$command";;`,
    "esac",
    `exec env ${exports} sh -c "$command"`,
    "",
  ].join("\n")

export const subModel = () => {
  const held = new Map<string, () => void>()
  const asked: Array<string> = []

  const reply = (content: string) =>
    `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\ndata: [DONE]\n\n`

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const task = /done-(\w+)/.exec(text(messages.findLast((m) => m.role === "user")))?.[1]
      const headers = { "content-type": "text/event-stream" }
      const last = messages.at(-1)
      const attached = /<machine>[^<]+<\/machine>(?:\n|\\n)<attachment>([^<]+)<\/attachment>/.exec(text(last))?.[1]

      if (last?.role === "user" && attached !== undefined)
        return new Response(toolCall("call-cat", "bash", { command: `cat ${attached}` }), { headers })
      const word = last?.role === "tool" ? /m1-word-(\w+)/.exec(text(last))?.[1] : undefined

      if (word !== undefined) return new Response(reply(`done-${task} ${word}`), { headers })

      if (task === undefined) return new Response(reply("ok"), { headers })

      if (messages.at(-1)?.role !== "tool") {
        asked.push(task)

        if (task.startsWith("held")) await new Promise<void>((resolve) => held.set(task, resolve))
      }

      return new Response(task.startsWith("quiet") ? reply(`done-${task}`) : sendOrReply(messages, `done-${task}`), {
        headers,
      })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    asked: (task: string) => asked.includes(task),
    release: (task: string) => held.get(task)?.(),
    stop: () => {
      for (const go of held.values()) go()
      server.stop(true)
    },
  }
}

export const stopVibestd = async (home: string) => {
  const text = await fs.readFile(path.join(home, "vibestd.pid"), "utf8").catch(() => "")
  const parsed = (text === "" ? {} : JSON.parse(text)) as { pid?: number; socket?: string; command?: Array<string> }
  const pid = parsed.pid

  if (pid === undefined || !alive(pid)) return

  if (parsed.socket !== path.join(home, "vibest.sock")) return
  const command = commandOf(pid)

  if (!parsed.command?.length || parsed.command.some((part) => !command.includes(part))) return
  process.kill(pid, "SIGTERM")

  for (const deadline = Date.now() + 2_000; alive(pid) && Date.now() < deadline;) await Bun.sleep(50)

  if (alive(pid)) process.kill(pid, "SIGKILL")
  await until(`vibestd ${pid} gone`, () => !alive(pid), 5_000)
}

const hcCore = async (w: World, tag: string, env: Record<string, string | undefined>) => {
  const hc = (...args: Array<string>) => w.run(w.root, ["hc", ...args], { env })
  const started = await hc("server", "start")
  expect(started.code === 0, `hc server start (${tag}): ${started.stderr}${started.stdout}`)

  return hc
}

export const cloneB = async (w: World, bRepo: string) => {
  const cloned = await w.run(w.root, ["git", "clone", "-q", w.origin, bRepo])
  expect(cloned.code === 0, `git clone: ${cloned.stderr}`)

  for (const [cwd, url] of [
    [bRepo, "https://example.com/o/shop"],
    [w.repository, "git@gh-shop:o/shop.git"],
  ] as const) {
    const set = await w.run(cwd, ["git", "remote", "set-url", "origin", url])
    expect(set.code === 0, `git remote set-url: ${set.stderr}`)
  }
}

export const vibestOn = (w: World, aEnv: Record<string, string>) => {
  const onA = (args: ReadonlyArray<string>) => w.run(w.repository, [binary, ...args], { env: aEnv })

  const okA = async (args: ReadonlyArray<string>) => {
    const r = await onA(args)
    expect(r.code === 0, `A: vibest ${args.join(" ")} exited ${r.code}: ${r.stderr}${r.stdout}`)

    return r.stdout
  }

  return { onA, okA }
}

export const noticesOf =
  (w: World) =>
  (id8: string, marker: string, machine = "mb") =>
    row<{ n: number }>(
      w,
      "SELECT count(*) AS n FROM inbox WHERE sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id) AND content LIKE ? AND content LIKE ? AND content LIKE ?",
      `%<session-id>${id8}</session-id>%`,
      `%<machine>${machine}</machine>%`,
      `%done-${marker}%`,
    )?.n ?? 0

export const setup = async (
  w: World,
  options: {
    readonly bSession?: boolean
    readonly aWithoutGrok?: boolean
    readonly aProject?: string
    readonly bBinary?: string
    readonly aServerBinary?: string
  } = {},
) => {
  needs("pi", "hc", "git")
  w.ownRuntimes.add("hc")
  const bin = path.join(w.root, "bin")
  const b = path.join(w.root, "b")
  const empty = path.join(w.root, "empty-zdotdir")

  for (const dir of [bin, b, empty, ...["home", "tmp", "r", "s", "c"].map((d) => path.join(b, d))])
    await fs.mkdir(dir, { recursive: true })
  const subs = subModel()
  const main = delegatingModel("pi")
  const piA = await piDir(w, "pi-a", main.url)
  const piB = await piDir(w, "pi-b", subs.url)
  const loginPath = w.env().PATH!

  const bEnv = {
    VIBEST_HOME: path.join(b, "home"),
    PATH: options.bBinary === undefined ? loginPath : `${path.dirname(options.bBinary)}:${loginPath}`,
    HC_SESSION: `${w.herdrSession.toLowerCase()}-b`,
    XDG_RUNTIME_DIR: path.join(b, "r"),
    XDG_STATE_HOME: path.join(b, "s"),
    XDG_CONFIG_HOME: path.join(b, "c"),
    PI_CODING_AGENT_DIR: piB,
    TMPDIR: path.join(b, "tmp"),
    ZDOTDIR: empty,
    HC_SOCKET: options.bSession ? undefined : path.join(b, "hc.sock"),
  }

  const exports = [
    ...(options.bSession ? ["-u HC_SOCKET"] : []),
    ...Object.entries(bEnv).flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${sh(v)}`])),
  ].join(" ")

  await fs.writeFile(path.join(bin, "ssh"), fakeSsh(w.root, exports, empty), { mode: 0o755 })
  const bRepo = path.join(b, "shop")
  await cloneB(w, bRepo)

  const hcB = await hcCore(w, "b", bEnv)

  const onB = (args: ReadonlyArray<string>, cwd = bRepo) =>
    w.run(cwd, [options.bBinary ?? binary, ...args], { env: bEnv })

  const okB = async (args: ReadonlyArray<string>) => {
    const r = await onB(args)
    expect(r.code === 0, `B: vibest ${args.join(" ")} exited ${r.code}: ${r.stderr}${r.stdout}`)

    return r.stdout
  }

  if (options.aWithoutGrok) await configurePlugins(w, (plugins) => [...plugins, "-vibest.harness-grok"])
  await okB(["project", "add"])

  const aEnv = {
    HC_SESSION: `${w.herdrSession}-a`,
    XDG_RUNTIME_DIR: path.join(w.root, "a-r"),
    XDG_STATE_HOME: path.join(w.root, "a-s"),
    XDG_CONFIG_HOME: path.join(w.root, "a-c"),
    PI_CODING_AGENT_DIR: piA,
    PATH: `${bin}:${loginPath}`,
    ZDOTDIR: empty,
  }

  for (const dir of ["a-r", "a-s", "a-c"]) await fs.mkdir(path.join(w.root, dir), { recursive: true })
  const hcA = await hcCore(w, "a", aEnv)
  await w.stopServer()
  const serverA = await w.run(w.repository, [options.aServerBinary ?? binary, "server", "start"], { env: aEnv })
  expect(serverA.code === 0, `A: vibest server start: ${serverA.stderr}`)
  await w.startEntry({
    harness: "pi",
    runtime: "hc",
    env: { PI_CODING_AGENT_DIR: piA },
    processEnv: { CLAUDE_CONFIG_DIR: undefined },
    extra: ["--runtime", "hc"],
    name: "a-main",
    ...(options.aProject !== undefined && { cwd: options.aProject }),
    hc: { run: hcA },
    timeoutMs: 60_000,
  })
  const { onA, okA } = vibestOn(w, aEnv)

  const bDb = dbAt(bEnv.VIBEST_HOME)

  const identity = async (home: string) =>
    JSON.parse(await fs.readFile(path.join(home, "identity.json"), "utf8")) as { id: string; name: string }

  const notices = noticesOf(w)

  const run = async (marker: string, machine = "mb") => {
    const printed = JSON.parse(
      await w.okViaEntry(["run", "--machine", machine, "pi", "--", ask(marker)], {
        env: aEnv,
        asIs: true,
        ...(options.aProject !== undefined && { cwd: options.aProject }),
      }),
    ) as { id: string; machine?: string }

    expect(printed.machine === machine && /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(printed.id), JSON.stringify(printed))

    return printed.id
  }

  const stop = async () => {
    subs.stop()
    main.stop()
    await stopVibestd(bEnv.VIBEST_HOME)
    await hcB("server", "stop")
    await hcA("server", "stop")
  }

  const aSocket = w.hcSocket
  const log = path.join(w.root, "ssh.log")

  const refusedOnA = async (marker: string, ...texts: ReadonlyArray<string>) => {
    const r = await w.viaEntry(["run", "--machine", "mb", "pi", "--", ask(marker)], {
      env: aEnv,
      asIs: true,
      ...(options.aProject !== undefined && { cwd: options.aProject }),
    })

    expect(r.code !== 0 && texts.every((text) => r.stderr.includes(text)), `run --machine mb: ${r.code} ${r.stderr}`)
  }

  const copiesOnB = (id: string) => bDb<{ n: number }>("SELECT count(*) AS n FROM session WHERE id = ?", id)?.n ?? 0

  const listedOnA = async (id: string) => {
    const r = await w.run(options.aProject ?? w.repository, [binary, "ls"], { env: aEnv })
    expect(r.code === 0, `A: vibest ls exited ${r.code}: ${r.stderr}${r.stdout}`)

    return (JSON.parse(r.stdout) as { sessions: Array<Listed> }).sessions.filter((s) => s.id === id)
  }

  const refusalNotices = (marker: string) =>
    row<{ n: number }>(
      w,
      "SELECT count(*) AS n FROM inbox WHERE content LIKE ? AND content LIKE ?",
      "%was not delivered: mb refused it:%",
      `%done-${marker}%`,
    )?.n ?? 0

  const refusedByB = async (marker: string, ...texts: ReadonlyArray<string>) => {
    const printed = JSON.parse(
      await w.okViaEntry(["run", "--machine", "mb", "pi", "--", ask(marker)], {
        env: aEnv,
        asIs: true,
        ...(options.aProject !== undefined && { cwd: options.aProject }),
      }),
    ) as { id: string; machine?: string; notes?: Array<string> }

    const note = printed.notes?.find((n) => n.startsWith("mb refused it: ")) ?? ""
    expect(
      printed.machine === "mb" && texts.every((text) => note.includes(text)),
      `run --machine mb printed ${JSON.stringify(printed)}`,
    )
    await until("one refusal notice on A", () => refusalNotices(marker) === 1, 30_000)
    const listed = await listedOnA(printed.id)
    expect(
      listed.length === 1 && listed[0]!.state === "refused" && listed[0]!.machine === "mb",
      `A's ls of the refused session: ${JSON.stringify(listed)}`,
    )
    expect(copiesOnB(printed.id) === 0, `B kept a refused session ${printed.id}`)

    return printed.id
  }

  const machineState = async () => (JSON.parse(await okA(["machine", "ls"])) as Array<Machine>)[0]?.state

  const cut = async () => {
    const pids = (await fs.readFile(path.join(w.root, "ssh.pids"), "utf8")).trim().split("\n").map(Number)
    await fs.writeFile(path.join(w.root, "down"), "")

    for (const pid of pids) if (alive(pid) && commandOf(pid).includes("vibest")) process.kill(pid, "SIGKILL")
    await until("mb not connected", async () => (await machineState()) !== "connected", 30_000)
  }

  const reconnect = async () => {
    await fs.rm(path.join(w.root, "down"), { force: true })
    await until("mb connected again", async () => (await machineState()) === "connected", 60_000)
  }

  const bPlugin = async (id: string, effect: string) => {
    const file = path.join(bEnv.VIBEST_HOME, "plugins", `${id}.ts`)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(
      file,
      `import fs from "node:fs"
import { Plugin } from "@vibest/plugin/effect"
import { Effect } from "effect"
export default Plugin.define({ id: ${JSON.stringify(id)}, effect: (ctx) => ${effect} })
`,
    )
    await until(
      `plugin ${id} active on B`,
      async () => /\n {2}✓ active: .*/.exec(await okB(["doctor"]))?.[0].includes(id) === true,
      60_000,
    )
  }

  return {
    b,
    bEnv,
    aEnv,
    aSocket,
    onA,
    okA,
    onB,
    okB,
    bDb,
    copiesOnB,
    listedOnA,
    refusedByB,
    machineState,
    cut,
    reconnect,
    bPlugin,
    identity,
    notices,
    run,
    refusedOnA,
    subs,
    main,
    log,
    stop,
    hcA,
    hcB,
  }
}

export type Setup = Awaited<ReturnType<typeof setup>>

const checks: ReadonlyArray<Check> = [
  {
    id: "M10",
    title: "vibest status gives this machine's load: cores, CPU in use, total and available memory, working executions",
    run: async (w) => {
      await w.ok(["server", "start"])
      const status = await w.json<{ server: { status: string; load?: MachineLoad } }>(["status"])
      expect(
        status.server.status === "running" && plausible(status.server.load),
        `status: ${JSON.stringify(status.server)}`,
      )
    },
  },
  {
    id: "M1",
    title:
      "machine add over a fake ssh records B's id, B records A as a remote, a second name for the same B is refused; vibest run --machine without --runtime finds B's checkout cloned with another URL form (A's remote an ssh alias) and records the session on A as running on mb and starts it on B under the same id in the runtime of A's entry session, A's ls lists it once with its machine, A's entry session gets one message with <session-id> and <machine>mb</machine>, B's outbox empties; send, result and peek reach B by the id alone (mb/<id> is rejected) and archive ends both copies; run --machine --file copies the file into B's project folder, the session on B gets a task naming A in <machine> and the copy in <attachment> and reads it there and archive removes it",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        const added = await s.okA(["machine", "add", "mb", "b-host"])
        const b = await s.identity(s.bEnv.VIBEST_HOME)
        const a = await s.identity(w.vibestHome)
        expect(added.includes(`(${b.id.slice(0, 8)})`), `machine add: ${added}`)
        const ssh = await fs.readFile(s.log, "utf8")
        expect(ssh.includes("BatchMode=yes") && ssh.includes("b-host") && ssh.includes("connect"), `ssh argv: ${ssh}`)
        let m: Machine | undefined
        await until(
          "mb connected",
          async () => {
            m = (JSON.parse(await s!.okA(["machine", "ls"])) as Array<Machine>)[0]

            return m?.state === "connected"
          },
          30_000,
        )
        expect(m?.state === "connected" && m.id === b.id, `machine ls: ${JSON.stringify(m)}`)
        const loaded = (JSON.parse(await s.okA(["machine", "ls"])) as Array<{ load?: MachineLoad }>)[0]
        expect(plausible(loaded?.load), `M10 mb load: ${JSON.stringify(loaded)}`)
        const remote = s.bDb<{ id: string; n: number }>("SELECT id, (SELECT count(*) FROM remote) AS n FROM remote")
        expect(remote?.n === 1 && remote.id === a.id, `B's remote rows: ${JSON.stringify(remote)}`)
        const again = await s.onA(["machine", "add", "mb-again", "b-host"])
        expect(again.code !== 0 && again.stderr.includes("already added as mb"), `second add: ${again.stderr}`)

        const id8 = await s.run("mone")
        expect(/^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(id8), `run --machine id ${id8}`)
        const bRows = (JSON.parse(await s.okB(["ls"])) as { sessions: Array<Listed> }).sessions
        expect(
          bRows.some((r) => r.id === id8 && r.runtime === "hc"),
          `B's ls (no --runtime: A sends its entry session's hc): ${JSON.stringify(bRows)}`,
        )
        const onA = row<{ machine: string }>(w, "SELECT machine FROM session WHERE id = ?", id8)
        expect(onA?.machine === "mb", `A's session row: ${JSON.stringify(onA)}`)
        await until("the message on A", () => s!.notices(id8, "mone") === 1, 120_000)
        await until(
          "A's entry session saw it",
          () =>
            s!.main.seen.some(
              (m) =>
                m.includes(`<session-id>${id8}</session-id>`) &&
                m.includes("<machine>mb</machine>") &&
                m.includes("done-mone"),
            ),
          120_000,
        )
        await until(
          "B's outbox empty",
          () => s!.bDb<{ n: number }>("SELECT count(*) AS n FROM outbox WHERE acked_at IS NULL")?.n === 0,
          30_000,
        )
        const slashRejected = await s.onA(["result", `mb/${id8}`])
        expect(slashRejected.code !== 0, `mb/${id8} should be rejected: ${slashRejected.stdout}${slashRejected.stderr}`)
        await s.okA(["send", id8, "--", ask("mtwo")])
        await until("the second notice", () => s!.notices(id8, "mtwo") === 1, 120_000)
        expect(s.notices(id8, "mone") === 1, "the first notice repeated")
        const result = JSON.parse(await s.okA(["result", id8])) as { id: string; machine: string }
        expect(result.machine === "mb" && result.id === id8, `result: ${JSON.stringify(result)}`)
        await s.okA(["peek", id8])
        const listed = await s.listedOnA(id8)
        expect(listed.length === 1 && listed[0]!.machine === "mb", `A's ls: ${JSON.stringify(listed)}`)
        await s.okA(["archive", id8])

        const started = s.bDb<{ remote: string | null; facts: string }>(
          `SELECT origin_remote AS remote, (SELECT group_concat(type, ' ') FROM
            (SELECT type FROM event WHERE aggregate_id = session.id ORDER BY seq)) AS facts
          FROM session WHERE id LIKE ?`,
          `${id8}%`,
        )

        expect(
          started?.remote === a.id &&
            /inbox\.enqueued\.1 session\.created\.1 .*process\.started\.1 .*execution\.allocated\.1 .*execution\.started\.1 .*execution\.succeeded\.1 .*session\.archived\.1/.test(
              started.facts,
            ),
          `B's session started for A: ${JSON.stringify(started)}`,
        )

        const outbox = () =>
          s!.bDb<{ queued: number; acked: number }>(
            `SELECT count(*) FILTER (WHERE type = 'remote.outbox.queued.1') AS queued,
              count(*) FILTER (WHERE type = 'remote.outbox.acked.1') AS acked FROM event`,
          )

        await until("B's outbox items all acked", () => {
          const o = outbox()

          return o !== null && o.queued >= 2 && o.queued === o.acked
        }).catch(() => fail(`B's outbox facts: ${JSON.stringify(outbox())}`))

        const notes = path.join(w.root, "m1-notes.md")
        await fs.writeFile(notes, "the answer is m1-word-hazel\n")

        const attached = JSON.parse(
          await w.okViaEntry(
            [
              "run",
              "--machine",
              "mb",
              "pi",
              "--file",
              notes,
              "--",
              "Reply done-mfile with the word in the attached file.",
            ],
            { env: s.aEnv, asIs: true },
          ),
        ) as { id: string; machine?: string }

        expect(attached.machine === "mb", `run --machine --file: ${JSON.stringify(attached)}`)
        const remoteId = attached.id
        const projects = path.join(s.bEnv.VIBEST_HOME, "projects")

        const sessionFolders = async () =>
          (
            await Promise.all(
              (await fs.readdir(projects).catch(() => [])).map(async (project) => {
                const folder = path.join(projects, project, "sessions", remoteId)

                return (await fs.stat(folder).then(
                  () => true,
                  () => false,
                ))
                  ? [folder]
                  : []
              }),
            )
          ).flat()

        const [bFolder] = await sessionFolders()
        expect(
          bFolder !== undefined &&
            (await fs.readFile(path.join(bFolder, "files", "m1-notes.md"), "utf8")) === "the answer is m1-word-hazel\n",
          `B has no copy for ${remoteId}: ${JSON.stringify(await sessionFolders())}`,
        )
        await until(
          "the session on B answers with the word from its copy",
          async () =>
            (
              (
                JSON.parse(await s!.okA(["result", remoteId])) as {
                  reply?: { text?: string | null } | null
                }
              ).reply?.text ?? ""
            ).includes("done-mfile hazel"),
          120_000,
        )
        await s.okA(["archive", remoteId])
        await until(`B removed ${bFolder} after archive`, async () => (await sessionFolders()).length === 0, 30_000)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M8",
    title:
      "an execution that ends on B without a send queues nothing in B's outbox and gives A's entry session no notice; vibest result on A returns the execution's reply",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const id8 = await s.run("quietone")
        await until(
          "B's execution completed",
          () =>
            s!.bDb<{ n: number }>(
              "SELECT count(*) AS n FROM execution WHERE session_id LIKE ? AND outcome = 'completed'",
              `${id8}%`,
            )?.n === 1,
          120_000,
        )
        await Bun.sleep(3_000)
        const queued = s.bDb<{ n: number }>("SELECT count(*) AS n FROM event WHERE type = 'remote.outbox.queued.1'")?.n
        expect(queued === 0, `${queued} remote.outbox.queued facts on B`)
        expect(s.notices(id8, "quietone") === 0, "A got a notice for an execution end")

        const got = JSON.parse(await s.okA(["result", id8])) as {
          reply?: { text?: string | null } | null
        }

        expect(got.reply?.text?.includes("done-quietone") === true, `result on A: ${JSON.stringify(got)}`)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M2",
    title:
      "recovery: a message sent while A's vibestd is stopped, and one sent while the ssh child is killed, each arrive once; A's ls shows mb not connected meanwhile",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const first = await s.run("heldone")
        await until("B's model got the first task", () => s!.subs.asked("heldone"), 120_000)
        await w.stopServer()
        s.subs.release("heldone")
        await until(
          "B's outbox row",
          () => s!.bDb<{ n: number }>("SELECT count(*) AS n FROM outbox WHERE acked_at IS NULL")?.n === 1,
          60_000,
        )
        await s.okA(["server", "start"])
        await until("the first notice", () => s!.notices(first, "heldone") === 1, 60_000)

        const second = await s.run("heldtwo")
        await until("B's model got the second task", () => s!.subs.asked("heldtwo"), 120_000)
        const pids = (await fs.readFile(path.join(w.root, "ssh.pids"), "utf8")).trim().split("\n")
        await fs.writeFile(path.join(w.root, "down"), "")
        process.kill(Number(pids.at(-1)), "SIGKILL")
        await until(
          "mb not connected in A's ls",
          async () =>
            (JSON.parse(await s!.okA(["ls"])) as { machines: Array<{ name: string; state: string }> }).machines.some(
              (m) => m.name === "mb" && m.state !== "connected",
            ),
          30_000,
        )
        s.subs.release("heldtwo")
        await until(
          "B's outbox row",
          () => s!.bDb<{ n: number }>("SELECT count(*) AS n FROM outbox WHERE acked_at IS NULL")?.n === 1,
          60_000,
        )
        await fs.rm(path.join(w.root, "down"))
        await until("the second notice", () => s!.notices(second, "heldtwo") === 1, 120_000)
        await Bun.sleep(2_000)
        expect(s.notices(first, "heldone") === 1 && s.notices(second, "heldtwo") === 1, "a notice repeated")
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M3",
    title: "two A's on one B: B records two peers; the second A gets nothing from the first's task and cannot list it",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const id8 = await s.run("m3")
        await until("the message on A", () => s!.notices(id8, "m3") === 1, 120_000)
        const a2 = { ...s.aEnv, VIBEST_HOME: path.join(w.root, "a2") }
        await fs.mkdir(a2.VIBEST_HOME, { recursive: true })
        const added = await w.run(w.repository, [binary, "machine", "add", "mb", "b-host"], { env: a2 })
        expect(added.code === 0, `second A machine add: ${added.stderr}`)
        const remotes = s.bDb<{ n: number }>("SELECT count(*) AS n FROM remote")?.n
        expect(remotes === 2, `B's remote rows: ${remotes}`)
        const listed = await w.run(w.repository, [binary, "ls"], { env: a2 })
        expect(listed.code === 0 && !listed.stdout.includes(id8), `second A's ls: ${listed.stdout}${listed.stderr}`)
        const got = await w.run(w.repository, [binary, "result", id8], { env: a2 })
        expect(got.code !== 0, `second A reached the first's session: ${got.stdout}`)
        await stopVibestd(a2.VIBEST_HOME)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M4",
    title:
      "forget: machine rm with a task held open; its message waits in B's outbox; machine add under another name delivers it once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["machine", "add", "mb", "b-host"])
        const id8 = await s.run("heldfour")
        await until("B's model got the task", () => s!.subs.asked("heldfour"), 120_000)
        await s.okA(["machine", "rm", "mb"])
        s.subs.release("heldfour")
        await until(
          "B's outbox row",
          () => s!.bDb<{ n: number }>("SELECT count(*) AS n FROM outbox WHERE acked_at IS NULL")?.n === 1,
          60_000,
        )
        await s.okA(["machine", "add", "mb2", "b-host"])
        await until("the notice under the new name", () => s!.notices(id8, "heldfour", "mb2") === 1, 60_000)
        expect(s.notices(id8, "heldfour", "mb") === 0, "a notice under the old name")
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M5",
    title:
      "clear failures: an unknown machine, vibest missing on the target, ssh exiting 255, the target being this vibestd, agents running vibest connect or machine add, a run --machine while mb is not connected (refused at once, nothing recorded on A), and a different vibestd behind the target",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)

        const failed = async (args: ReadonlyArray<string>, text: string) => {
          const r = args[0] === "run" ? await w.viaEntry(args, { env: s!.aEnv, asIs: true }) : await s!.onA(args)
          expect(r.code !== 0 && r.stderr.includes(text), `vibest ${args.join(" ")}: ${r.code} ${r.stderr}${r.stdout}`)
        }

        await failed(["run", "--machine", "nosuch", "pi", "--", "x"], `unknown machine "nosuch"`)
        await failed(["machine", "add", "m", "bare-host"], "vibest is not installed on m")
        await failed(["machine", "add", "m", "refused-host"], "Connection refused")
        await failed(["machine", "add", "m", "self-host"], "m is this vibestd")
        expect(JSON.parse(await s.okA(["machine", "ls"])).length === 0, "a failed add was recorded")

        await s.okA(["machine", "add", "mb", "b-host"])

        const agent = { VIBEST_SESSION_ID: crypto.randomUUID() }

        for (const args of [["connect"], ["machine", "add", "x", "b-host"]]) {
          const r = await w.run(w.repository, [binary, ...args], { env: { ...s.aEnv, ...agent } })
          expect(
            r.code !== 0 && /agent may not run|only the user/.test(r.stderr),
            `agent ran vibest ${args.join(" ")}: ${r.stderr}`,
          )
        }

        await fs.writeFile(path.join(w.root, "down"), "")
        await stopVibestd(s.bEnv.VIBEST_HOME)
        await until("mb not connected", async () => (await s!.machineState()) !== "connected", 60_000)
        const recorded = () => row<{ n: number }>(w, "SELECT count(*) AS n FROM session WHERE machine = 'mb'")?.n
        await failed(["run", "--machine", "mb", "pi", "--", "x"], "mb")
        expect(recorded() === 0, `a refused run --machine left ${recorded()} sessions on A`)
        await fs.rename(path.join(s.bEnv.VIBEST_HOME, "identity.json"), path.join(s.b, "identity.json.old"))
        await fs.rm(path.join(w.root, "down"))
        await until(
          "mb different",
          async () => (JSON.parse(await s!.okA(["machine", "ls"])) as Array<Machine>)[0]?.state === "different",
          60_000,
        )
        await failed(["run", "--machine", "mb", "pi", "--", "x"], "now answers as a different vibestd")
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M9",
    title:
      "harness ls --machine: A removes the builtin grok plugin and B keeps it; A's harness ls has no grok, --machine mb lists grok with the same shape, A's watch stream gets B's harness rows tagged machine mb once mb connects, A's entry session gets the same list, and after B stops the call fails saying mb is not connected",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w, { aWithoutGrok: true })
        const watch = await vibestdWatchEvents(w, w.repository)
        await s.okA(["machine", "add", "mb", "b-host"])

        type Entry = HarnessInfo

        const names = (list: Array<Entry>) => list.map((e) => e.id)
        const local = JSON.parse(await s.okA(["harness", "ls"])) as Array<Entry>
        expect(!names(local).includes("grok"), `A lists grok: ${names(local)}`)
        const remote = JSON.parse(await s.okA(["harness", "ls", "--machine", "mb"])) as Array<Entry>
        const grok = remote.find((e) => e.id === "grok")
        expect(
          grok !== undefined && Object.keys(grok).sort().join() === Object.keys(local[0]!).sort().join(),
          `B's list: ${JSON.stringify(remote)}`,
        )

        const fromAgent = JSON.parse(
          await w.okViaEntry(["harness", "ls", "--machine", "mb"], { env: s.aEnv, asIs: true }),
        ) as Array<Entry>

        expect(
          names(fromAgent).join() === names(remote).join(),
          `the entry session's list: ${JSON.stringify(fromAgent)}`,
        )
        await until(
          "A's watch stream relays mb's grok row",
          async () =>
            watch.events.some(
              (e) => e.machine === "mb" && e.harness?.id === "grok" && Predicate.isTagged(e, "Harness"),
            ),
          30_000,
        )
        watch.close()
        const unknown = await s.onA(["harness", "ls", "--machine", "nosuch"])
        expect(unknown.code !== 0 && unknown.stderr.includes(`unknown machine "nosuch"`), unknown.stderr)

        await fs.writeFile(path.join(w.root, "down"), "")
        await stopVibestd(s.bEnv.VIBEST_HOME)
        await until(
          "mb not connected",
          async () => (JSON.parse(await s!.okA(["machine", "ls"])) as Array<Machine>)[0]?.state !== "connected",
          60_000,
        )
        const lost = (JSON.parse(await s.okA(["machine", "ls"])) as Array<{ load?: unknown; loadError?: string }>)[0]
        expect(
          lost?.load === undefined && lost?.loadError?.includes("mb") === true,
          `M10 mb down reads as a load: ${JSON.stringify(lost)}`,
        )
        const down = await s.onA(["harness", "ls", "--machine", "mb"])
        expect(
          down.code !== 0 && down.stdout.trim() === "" && /mb/.test(down.stderr),
          `B down: ${down.stderr}${down.stdout}`,
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M6",
    title:
      "terminals on another machine: machine add mirrors B's hc core into A's hc; a run --machine row's address is A's hc terminal; typing into it on A starts a typed execution on B whose message arrives once; a rename in hc is followed; a mirror removed in hc is added back by the next ls and result; machine rm removes it from hc whatever its name",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w, { bSession: true })

        const hcRows = async () => {
          const r = await s!.hcA("machine", "ls", "--json")
          expect(r.code === 0, `hc machine ls on A: ${r.stderr}`)
          const parsed = JSON.parse(r.stdout) as Array<HcMachine> | { machines: Array<HcMachine> }

          return Array.isArray(parsed) ? parsed : parsed.machines
        }

        const status = JSON.parse((await s.hcB("server", "status", "--json")).stdout) as {
          core?: { id?: string }
          id?: string
        }

        const core = status.core?.id ?? status.id ?? ""
        expect(core !== "", `B's hc core id: ${JSON.stringify(status)}`)
        const added = await s.okA(["machine", "add", "mb", "b-host"])
        expect(added.includes("hc: added mb to herdr-core here"), `machine add: ${added}`)
        const mirrored = (await hcRows()).filter((m) => m.id === core)
        expect(
          mirrored.length === 1 && mirrored[0]!.name === "mb" && mirrored[0]!.session === s.bEnv.HC_SESSION,
          `A's hc machines: ${JSON.stringify(await hcRows())}`,
        )
        const ssh = await fs.readFile(s.log, "utf8")
        expect(ssh.includes(`HC_SESSION=${s.bEnv.HC_SESSION} exec`), `hc's own dial is not in the ssh log: ${ssh}`)
        const machines = JSON.parse(await s.okA(["machine", "ls"])) as Array<MachineView>
        const hc = machines[0]?.runtimes?.find((r) => r.kind === "hc")
        expect(
          hc?.status === "online" && hc.here.visible && hc.here.as === "mb",
          `machine ls: ${JSON.stringify(machines)}`,
        )

        const id8 = await s.run("msix")

        const bRow = (JSON.parse(await s.okB(["ls"])) as { sessions: Array<Listed> }).sessions.find((r) =>
          r.id?.startsWith(id8),
        )

        expect(bRow?.runtime === "hc", `B's row: ${JSON.stringify(bRow)}`)

        const shown = async () =>
          (JSON.parse(await s!.okA(["ls"])) as { sessions: Array<Listed> }).sessions.find(
            (r) => r.machine === "mb" && r.id?.startsWith(id8),
          )

        let first: Listed | undefined
        await until(
          "A's row has its terminal",
          async () => {
            first = await shown()

            return (first?.terminal?.target.address ?? "") !== ""
          },
          60_000,
        )
        expect(
          /^mb\/t\d+$/.test(first?.terminal?.target.address ?? "") &&
            (first?.terminal?.target.socket === undefined || first.terminal.target.socket === s.aSocket),
          `A's row: ${JSON.stringify(first)}`,
        )
        const terminal = first!.terminal!.target.address!
        const byLabel = await s.hcA("ls", "--json", "--label", `vibest.session=${bRow!.id}`)
        expect(byLabel.stdout.includes(`"${terminal}"`), `hc ls on A: ${byLabel.stdout}${byLabel.stderr}`)
        await until("the first notice", () => s!.notices(id8, "msix") === 1, 120_000)

        const typed = await s.hcA("send", terminal, ask("mstep"))
        expect(typed.code === 0, `hc send on A: ${typed.stderr}`)
        await until("B saw the typed execution", () => s!.subs.asked("mstep"), 120_000)
        await until(
          "B recorded a typed execution",
          () =>
            (s!.bDb<{ n: number }>(
              "SELECT count(*) AS n FROM execution WHERE session_id = ? AND typed IS NOT NULL",
              bRow!.id!,
            )?.n ?? 0) === 1,
          60_000,
        )
        await until("the typed execution's notice", () => s!.notices(id8, "mstep") === 1, 120_000)

        const renamed = await s.hcA("machine", "rename", "mb", "mbx")
        expect(renamed.code === 0, `hc machine rename: ${renamed.stderr}`)
        const followed = await shown()
        expect(
          followed?.terminal?.target.address?.startsWith("mbx/t") === true,
          `after the rename: ${JSON.stringify(followed)}`,
        )
        expect((await hcRows()).length === 1, `a second mirror after the rename: ${JSON.stringify(await hcRows())}`)

        const dials = (await fs.readFile(s.log, "utf8")).split("\n").filter((l) => l.includes("vibest connect")).length
        expect((await s.hcA("machine", "rm", "mbx")).code === 0, "hc machine rm mbx")
        const repaired = await shown()
        expect(
          repaired?.terminal?.target.address?.startsWith("mb/t") === true,
          `ls after hc machine rm: ${JSON.stringify(repaired)}`,
        )
        expect(
          (await hcRows()).some((m) => m.id === core && m.name === "mb"),
          `A's hc after the repair: ${JSON.stringify(await hcRows())}`,
        )
        expect((await s.hcA("machine", "rm", "mb")).code === 0, "hc machine rm mb")
        const got = JSON.parse(await s.okA(["result", id8])) as Listed
        expect(
          got.terminal?.target.address?.startsWith("mb/t") === true,
          `result after hc machine rm: ${JSON.stringify(got)}`,
        )
        const dialsAfter = (await fs.readFile(s.log, "utf8")).split("\n").filter((l) => l.includes("vibest connect"))
        expect(dialsAfter.length === dials, "vibest reconnected to repair")

        expect((await s.hcA("machine", "rename", "mb", "vps")).code === 0, "hc machine rename mb vps")
        const removed = JSON.parse(await s.okA(["machine", "rm", "mb"])) as { notes: Array<unknown> }
        expect(removed.notes.length === 0, `machine rm notes: ${JSON.stringify(removed)}`)
        expect(
          !(await hcRows()).some((m) => m.id === core),
          `A's hc after machine rm: ${JSON.stringify(await hcRows())}`,
        )
        const again = await s.okA(["machine", "add", "mb", "b-host"])
        expect(again.includes("hc: added mb"), `machine add again: ${again}`)
        expect(
          (await hcRows()).some((m) => m.id === core && m.name === "mb"),
          "added again",
        )
      } finally {
        await s?.stop()
      }
    },
  },
]

export default checks
