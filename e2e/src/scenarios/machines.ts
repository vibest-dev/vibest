import fs from "node:fs/promises"
import path from "node:path"

import { commandOf } from "@vibest/vitest/reap"

import type { Check } from "../check.ts"
import { ask, delegatingModel, type Message, piDir, sendOrReply, text, toolCall } from "../fake-model.ts"
import { type HarnessInfo, type HarnessModel } from "../harness-info.ts"
import { alive, binary, dbAt, expect, fail, needs, row, until, vibestdEvents, type World } from "../world.ts"
import { configurePlugins } from "../world/plugins.ts"
import { fakeSsh, sh, sshChildren } from "./fake-ssh.ts"

type Environment = { name: string; environmentId: string; status: string; why?: string }

type Listed = {
  sessionId: string
  state?: string
  environmentId: string
  runtime?: string
  terminal?: { runtime: string; environmentId?: string; target: { address?: string; socket?: string } } | null
}

type HcMachine = { id: string; name: string; session?: string | null }

type EnvironmentLoad = {
  sampledAt: number
  cpu: { count: number; utilization: number | null }
  memory: { total: number; available: number }
  executions: { working: number }
}

const plausible = (load: EnvironmentLoad | undefined) =>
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

type EnvironmentView = {
  runtimes?: Array<{ runtime: string; status: string }>
  here?: Array<{ runtime: string; visible: boolean; as?: string; note?: string }>
}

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

      const attached = /<environment-id>[^<]+<\/environment-id>(?:\n|\\n)<attachment>([^<]+)<\/attachment>/.exec(
        text(last),
      )?.[1]

      if (last?.role === "user" && attached !== undefined)
        return new Response(toolCall("call-cat", "bash", { command: `cat ${attached}` }), { headers })
      const word = last?.role === "tool" ? /m1-word-(\w+)/.exec(text(last))?.[1] : undefined

      if (word !== undefined) return new Response(reply(`done-${task} ${word}`), { headers })

      if (task === undefined) return new Response(reply("ok"), { headers })

      if (task.startsWith("asks") && last?.role === "user")
        return new Response(toolCall("call-ask", "bash", { command: `${binary} attention open 'pick a or b'` }), {
          headers,
        })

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

export const recordedVibestd = (home: string) => fs.readFile(path.join(home, "vibestd.json"), "utf8").catch(() => "")

export const stopVibestd = async (home: string) => {
  const text = await recordedVibestd(home)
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

export const environmentIdOn = async (ok: (args: ReadonlyArray<string>) => Promise<string>) =>
  (JSON.parse(await ok(["environment", "ls"])) as { environmentId: string }).environmentId

export const noticesOf = (w: World, environmentId: string) => (id: string, marker: string) =>
  row<{ n: number }>(
    w,
    "SELECT count(*) AS n FROM inbox WHERE source_environment_id = ? AND sender_session_id = ? AND sender_type = 'session' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id) AND text LIKE ? AND text LIKE ? AND text LIKE ?",
    environmentId,
    id,
    `%<session-id>${id}</session-id>%`,
    `%<environment-id>${environmentId}</environment-id>%`,
    `%done-${marker}%`,
  )?.n ?? 0

export const setup = async (
  w: World,
  options: {
    readonly bSession?: boolean
    readonly aWithoutGrok?: boolean
    readonly bModels?: ReadonlyArray<string>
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

  for (const dir of [bin, b, empty, ...["home", "tmp", "r", "s"].map((d) => path.join(b, d))])
    await fs.mkdir(dir, { recursive: true })
  const subs = subModel()
  const main = delegatingModel("pi")
  const piA = await piDir(w, "pi-a", main.url)
  const piB = await piDir(w, "pi-b", subs.url, options.bModels)
  const loginPath = w.env().PATH!

  const bEnv = {
    VIBEST_HOME: path.join(b, "home"),
    VIBEST_TEST_BUILTINS: b,
    PATH: options.bBinary === undefined ? loginPath : `${path.dirname(options.bBinary)}:${loginPath}`,
    HC_SESSION: `${w.herdrSession.toLowerCase()}-b`,
    XDG_RUNTIME_DIR: path.join(b, "r"),
    XDG_STATE_HOME: path.join(b, "s"),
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
    PI_CODING_AGENT_DIR: piA,
    PATH: `${bin}:${loginPath}`,
    ZDOTDIR: empty,
  }

  for (const dir of ["a-r", "a-s"]) await fs.mkdir(path.join(w.root, dir), { recursive: true })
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

  const bId = await environmentIdOn(okB)
  const notices = noticesOf(w, bId)

  const run = async (marker: string) => {
    const printed = JSON.parse(
      await w.okViaEntry(["run", "--environment", bId, "--harness", "pi", "--", ask(marker)], {
        env: aEnv,
        asIs: true,
        ...(options.aProject !== undefined && { cwd: options.aProject }),
      }),
    ) as { sessionId: string; environmentId: string }

    expect(
      printed.environmentId === bId && /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(printed.sessionId),
      JSON.stringify(printed),
    )

    return printed.sessionId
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
    const r = await w.viaEntry(["run", "--environment", bId, "--harness", "pi", "--", ask(marker)], {
      env: aEnv,
      asIs: true,
      ...(options.aProject !== undefined && { cwd: options.aProject }),
    })

    expect(
      r.code !== 0 && texts.every((text) => r.stderr.includes(text)),
      `run --environment <uuid>: ${r.code} ${r.stderr}`,
    )
  }

  const copiesOnB = (id: string) => bDb<{ n: number }>("SELECT count(*) AS n FROM session WHERE id = ?", id)?.n ?? 0

  const listedOnA = async (id: string) => {
    const r = await w.run(options.aProject ?? w.repository, [binary, "ls"], { env: aEnv })
    expect(r.code === 0, `A: vibest ls exited ${r.code}: ${r.stderr}${r.stdout}`)

    return (JSON.parse(r.stdout) as { data: Array<Listed> }).data.filter((s) => s.sessionId === id)
  }

  const refusedByB = async (marker: string, ...texts: ReadonlyArray<string>) => {
    const sessionsOnB = () => bDb<{ n: number }>("SELECT count(*) AS n FROM session")?.n ?? 0
    const before = sessionsOnB()
    await refusedOnA(marker, ...texts)
    const onA = row<{ n: number }>(w, "SELECT count(*) AS n FROM inbox WHERE text LIKE ?", `%done-${marker}%`)?.n
    expect(
      onA === 0 && sessionsOnB() === before,
      `a refused run left ${onA} inputs on A and ${sessionsOnB() - before} sessions on B`,
    )
  }

  const environmentState = async () =>
    (JSON.parse(await okA(["environment", "ls"])) as { data: Array<Environment> }).data[0]?.status

  const cut = async () => {
    const pids = await sshChildren(w.root)
    await fs.writeFile(path.join(w.root, "down"), "")

    for (const pid of pids) process.kill(pid, "SIGKILL")
    await until("mb not connected", async () => (await environmentState()) !== "connected", 30_000)
  }

  const reconnect = async () => {
    await fs.rm(path.join(w.root, "down"), { force: true })
    await until("mb connected again", async () => (await environmentState()) === "connected", 60_000)
  }

  const bPlugin = async (id: string, effect: string) => {
    const file = path.join(bEnv.VIBEST_HOME, "plugins", `${id}.ts`)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(
      file,
      `import fs from "node:fs"
import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({ id: ${JSON.stringify(id)}, effect: (ctx) => ${effect} })
`,
    )
    await until(
      `plugin ${id} active on B`,
      async () => /\nPlugins: .*/.exec((await onB(["doctor"])).stdout)?.[0].includes(`${id} (yours)`) === true,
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
    bId,
    copiesOnB,
    listedOnA,
    refusedByB,
    environmentState,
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
    title:
      "vibest status gives this environment's load: cores, CPU in use, total and available memory, working executions",
    run: async (w) => {
      await w.ok(["server", "start"])
      const status = await w.json<{ server: object | null; load: EnvironmentLoad | null }>(["status"])
      expect(status.server !== null && plausible(status.load ?? undefined), `status: ${JSON.stringify(status)}`)
    },
  },
  {
    id: "M1",
    title:
      "environment add over a fake ssh records B's id, B records A as a remote, a second name for the same B is refused; vibest run --environment without --runtime finds B's checkout cloned with another URL form (A's remote an ssh alias) and starts it on B in the runtime of A's root session and prints B's environment and bare session ids, A keeps no row of it, A's ls lists it once with its environment id, A's root session gets one message with <session-id> and <environment-id>, B's outbox empties; send, result and read (by B's name) reach B with --environment (B's id alone is not found on A) and archive ends it on B; run --environment --file copies the file into B's project folder, the session on B gets a task naming A in <environment-id> and the copy in <attachment> and reads it there and archive removes it",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        const added = await s.okA(["environment", "add", "mb", "b-host"])
        const b = await s.identity(s.bEnv.VIBEST_HOME)
        const a = await s.identity(w.vibestHome)
        expect(
          (JSON.parse(added) as { environment: Environment }).environment.environmentId === b.id &&
            s.bId === b.id &&
            a.id === w.environmentId,
          `environment add: ${added}`,
        )
        const ssh = await fs.readFile(s.log, "utf8")
        expect(ssh.includes("BatchMode=yes") && ssh.includes("b-host") && ssh.includes("connect"), `ssh argv: ${ssh}`)
        let m: Environment | undefined
        await until(
          "mb connected",
          async () => {
            m = (JSON.parse(await s!.okA(["environment", "ls"])) as { data: Array<Environment> }).data[0]

            return m?.status === "connected"
          },
          30_000,
        )
        expect(
          m?.status === "connected" && m.environmentId === b.id && m.name === "mb",
          `environment ls: ${JSON.stringify(m)}`,
        )

        const loaded = JSON.parse(
          await s.okA(["api", "experimental.environment.load", "--environment-id", s.bId]),
        ) as EnvironmentLoad

        expect(plausible(loaded), `M10 mb load: ${JSON.stringify(loaded)}`)
        const remote = s.bDb<{ id: string; n: number }>("SELECT id, (SELECT count(*) FROM remote) AS n FROM remote")
        expect(remote?.n === 1 && remote.id === a.id, `B's remote rows: ${JSON.stringify(remote)}`)
        const again = await s.onA(["environment", "add", "mb-again", "b-host"])
        expect(again.code !== 0 && again.stderr.includes("already added as mb"), `second add: ${again.stderr}`)

        const id8 = await s.run("mone")
        const bRows = (JSON.parse(await s.okB(["ls"])) as { data: Array<Listed> }).data
        expect(
          bRows.some((r) => r.sessionId === id8 && r.runtime === "hc"),
          `B's ls (no --runtime: A sends its root session's hc): ${JSON.stringify(bRows)}`,
        )
        const onA = row<{ n: number }>(w, "SELECT count(*) AS n FROM session WHERE id = ?", id8)?.n
        expect(onA === 0, `A keeps ${onA} rows of the session on mb`)
        await until("the message on A", () => s!.notices(id8, "mone") === 1, 120_000)
        await until(
          "A's root session saw it",
          () =>
            s!.main.seen.some(
              (m) =>
                m.includes(`<session-id>${id8}</session-id>`) &&
                m.includes(`<environment-id>${b.id}</environment-id>`) &&
                m.includes("done-mone"),
            ),
          120_000,
        )
        await until(
          "B's outbox empty",
          () => s!.bDb<{ n: number }>("SELECT count(*) AS n FROM outbox WHERE acked_at IS NULL")?.n === 0,
          30_000,
        )
        const bare = await s.onA(["result", id8])
        expect(bare.code !== 0, `B's id alone should not be found on A: ${bare.stdout}${bare.stderr}`)
        await s.okA(["send", id8, "--environment", s.bId, "--", ask("mtwo")])
        await until("the second notice", () => s!.notices(id8, "mtwo") === 1, 120_000)
        expect(s.notices(id8, "mone") === 1, "the first notice repeated")

        const result = (
          JSON.parse(await s.okA(["result", id8, "--environment", s.bId])) as {
            session: { sessionId: string; environmentId: string }
          }
        ).session

        expect(result.environmentId === s.bId && result.sessionId === id8, `result: ${JSON.stringify(result)}`)
        await s.okA(["read", id8, "--environment", "mb"])
        const listed = await s.listedOnA(id8)
        expect(listed.length === 1 && listed[0]!.environmentId === s.bId, `A's ls: ${JSON.stringify(listed)}`)
        await s.okA(["archive", id8, "--environment", s.bId])

        const started = s.bDb<{ origin: string | null; facts: string }>(
          `SELECT origin_environment_id AS origin, (SELECT group_concat(type, ' ') FROM
            (SELECT type FROM event WHERE aggregate_id = session.id ORDER BY seq)) AS facts
          FROM session WHERE id = ?`,
          id8,
        )

        expect(
          started?.origin === a.id &&
            /inbox\.enqueued\.4 session\.created\.4 .*process\.started\.2 .*execution\.allocated\.1 .*execution\.started\.1 .*execution\.completed\.1 .*session\.archived\.3/.test(
              started.facts,
            ),
          `B's session started for A: ${JSON.stringify(started)}`,
        )

        const outbox = () =>
          s!.bDb<{ queued: number; acked: number }>(
            `SELECT count(*) FILTER (WHERE type = 'remote.outbox.queued.4') AS queued,
              count(*) FILTER (WHERE type = 'remote.outbox.acked.3') AS acked FROM event`,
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
              "--environment",
              s.bId,
              "--harness",
              "pi",
              "--file",
              notes,
              "--",
              "Reply done-mfile with the word in the attached file.",
            ],
            { env: s.aEnv, asIs: true },
          ),
        ) as { sessionId: string; environmentId: string }

        expect(attached.environmentId === s.bId, `run --environment --file: ${JSON.stringify(attached)}`)
        const remoteId = attached.sessionId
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
        let answered = ""
        await until(
          "the session on B answers with the word from its copy",
          async () => {
            const r = await s!.onA(["result", remoteId, "--environment", s!.bId])
            answered = `${r.code} ${r.stdout}${r.stderr}`

            return (
              r.code === 0 &&
              (JSON.parse(r.stdout) as { reply?: { text?: string | null } | null }).reply?.text?.includes(
                "done-mfile hazel",
              ) === true
            )
          },
          120_000,
        ).catch(() => fail(`result ${remoteId} on A: ${answered}`))
        await s.okA(["archive", remoteId, "--environment", s.bId])
        await until(`B removed ${bFolder} after archive`, async () => (await sessionFolders()).length === 0, 30_000)
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M8",
    title:
      "an execution that ends on B without a send queues nothing in B's outbox and gives A's root session no notice; vibest result on A returns the execution's reply",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        const id8 = await s.run("quietone")
        await until(
          "B's execution completed",
          () =>
            s!.bDb<{ n: number }>(
              "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'",
              id8,
            )?.n === 1,
          120_000,
        )
        await Bun.sleep(3_000)
        const queued = s.bDb<{ n: number }>("SELECT count(*) AS n FROM event WHERE type = 'remote.outbox.queued.4'")?.n
        expect(queued === 0, `${queued} remote.outbox.queued facts on B`)
        expect(s.notices(id8, "quietone") === 0, "A got a notice for an execution end")

        const got = JSON.parse(await s.okA(["result", id8, "--environment", s.bId])) as {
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
        await s.okA(["environment", "add", "mb", "b-host"])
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
        const pids = await sshChildren(w.root)
        await fs.writeFile(path.join(w.root, "down"), "")

        for (const pid of pids) process.kill(pid, "SIGKILL")
        await until(
          "mb not connected in A's ls",
          async () =>
            (JSON.parse(await s!.okA(["ls"])) as { environments: Array<Environment> }).environments.some(
              (m) => m.environmentId === s!.bId && m.name === "mb" && m.status !== "connected",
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
        await s.okA(["environment", "add", "mb", "b-host"])
        const id8 = await s.run("m3")
        await until("the message on A", () => s!.notices(id8, "m3") === 1, 120_000)
        const a2 = { ...s.aEnv, VIBEST_HOME: path.join(w.root, "a2") }
        await fs.mkdir(a2.VIBEST_HOME, { recursive: true })
        const added = await w.run(w.repository, [binary, "environment", "add", "mb", "b-host"], { env: a2 })
        expect(added.code === 0, `second A environment add: ${added.stderr}`)
        const remotes = s.bDb<{ n: number }>("SELECT count(*) AS n FROM remote")?.n
        expect(remotes === 2, `B's remote rows: ${remotes}`)
        const outside = await fs.mkdtemp(path.join(w.root, "m3-outside-"))
        const listed = await w.run(outside, [binary, "ls"], { env: a2 })
        expect(listed.code === 0 && !listed.stdout.includes(id8), `second A's ls: ${listed.stdout}${listed.stderr}`)
        const got = await w.run(w.repository, [binary, "result", id8, "--environment", s.bId], { env: a2 })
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
      "forget: environment rm with a task held open; its message waits in B's outbox; environment add under another name delivers it once",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w)
        await s.okA(["environment", "add", "mb", "b-host"])
        const id8 = await s.run("heldfour")
        await until("B's model got the task", () => s!.subs.asked("heldfour"), 120_000)
        await s.okA(["environment", "rm", s.bId])
        s.subs.release("heldfour")
        await until(
          "B's outbox row",
          () => s!.bDb<{ n: number }>("SELECT count(*) AS n FROM outbox WHERE acked_at IS NULL")?.n === 1,
          60_000,
        )
        await s.okA(["environment", "add", "mb2", "b-host"])
        const peers = (JSON.parse(await s.okA(["environment", "ls"])) as { data: Array<Environment> }).data
        expect(
          peers.length === 1 && peers[0]!.name === "mb2" && peers[0]!.environmentId === s.bId,
          JSON.stringify(peers),
        )
        await until("the notice after re-adding B", () => s!.notices(id8, "heldfour") === 1, 60_000)
        expect(
          row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM inbox WHERE sender_session_id = ? AND text LIKE '%done-heldfour%'",
            id8,
          )?.n === 1,
          "a duplicate notice after the rename",
        )
      } finally {
        await s?.stop()
      }
    },
  },
  {
    id: "M9",
    title:
      "harness ls --environment: A removes the builtin grok plugin and B keeps it; A's harness ls has no grok, --environment <uuid> lists grok with the same shape as B's own harness ls, harness models pi --environment <uuid> answers B's own pi model list, with a model only B has, A's event stream relays mb's server.connected tagged with B's environment id once mb connects, A's root session gets the same list, and after B stops the call fails saying mb is not connected",
    run: async (w) => {
      let s: Setup | undefined

      try {
        s = await setup(w, { aWithoutGrok: true, bModels: ["m", "m9-b"] })
        const events = await vibestdEvents(w, w.repository)
        await s.okA(["environment", "add", "mb", "b-host"])

        type Entry = HarnessInfo

        const names = (list: Array<Entry>) => list.map((e) => e.harnessId)
        const local = (JSON.parse(await s.okA(["harness", "ls"])) as { data: Array<Entry> }).data
        expect(!names(local).includes("grok"), `A lists grok: ${names(local)}`)

        const remote = (JSON.parse(await s.okA(["harness", "ls", "--environment", s.bId])) as { data: Array<Entry> })
          .data

        const own = (JSON.parse(await s.okB(["harness", "ls"])) as { data: Array<Entry> }).data

        const grokKeys = (list: Array<Entry>) =>
          Object.keys(list.find((e) => e.harnessId === "grok") ?? {})
            .sort()
            .join()

        expect(
          grokKeys(remote) !== "" && grokKeys(remote) === grokKeys(own),
          `B's list through A: ${JSON.stringify(remote)}, B's own: ${JSON.stringify(own)}`,
        )

        const modelIds = (out: string) =>
          (JSON.parse(out) as { data: Array<HarnessModel> }).data.map((m) => m.modelId).join()

        const aModels = modelIds(await s.okA(["harness", "models", "pi"]))
        const bModels = modelIds(await s.okB(["harness", "models", "pi"]))
        const routedModels = modelIds(await s.okA(["harness", "models", "pi", "--environment", s.bId]))
        expect(
          bModels.includes("m9-b") && !aModels.includes("m9-b") && routedModels === bModels,
          `harness models pi --environment: ${routedModels}, B's own: ${bModels}, A's own: ${aModels}`,
        )

        const fromAgent = (
          JSON.parse(await w.okViaEntry(["harness", "ls", "--environment", s.bId], { env: s.aEnv, asIs: true })) as {
            data: Array<Entry>
          }
        ).data

        expect(
          names(fromAgent).join() === names(remote).join(),
          `the root session's list: ${JSON.stringify(fromAgent)}`,
        )
        await until(
          "A's event stream relays mb's server.connected",
          async () => events.events.some((e) => e.environmentId === s!.bId && e.type === "server.connected"),
          30_000,
        )
        events.close()
        const unknownId = crypto.randomUUID()
        const unknown = await s.onA(["harness", "ls", "--environment", unknownId])
        expect(unknown.code !== 0 && unknown.stderr.includes(`unknown environment ${unknownId}`), unknown.stderr)

        await fs.writeFile(path.join(w.root, "down"), "")
        await stopVibestd(s.bEnv.VIBEST_HOME)
        await until(
          "mb not connected",
          async () =>
            (JSON.parse(await s!.okA(["environment", "ls"])) as { data: Array<Environment> }).data[0]?.status !==
            "connected",
          60_000,
        )

        const lost = await s.onA(["api", "experimental.environment.load", "--environment-id", s.bId])
        expect(
          lost.code !== 0 && lost.stdout.trim() === "" && lost.stderr.includes(s.bId),
          `M10 mb down reads as a load: ${lost.stdout}${lost.stderr}`,
        )
        const down = await s.onA(["harness", "ls", "--environment", s.bId])
        expect(
          down.code !== 0 && down.stdout.trim() === "" && down.stderr.includes(s.bId),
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
      "terminals in another environment: environment add mirrors B's hc core into A's hc; a run --environment row's address is A's hc terminal; typing into it on A starts a typed execution on B whose message arrives once; a rename in hc is followed; a mirror removed in hc is not added back by ls or result but by the next run --environment; environment rm removes it from hc whatever its name",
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
        const added = await s.okA(["environment", "add", "mb", "b-host"])
        expect(added.includes("hc: added mb to herdr-core here"), `environment add: ${added}`)
        const mirrored = (await hcRows()).filter((m) => m.id === core)
        expect(
          mirrored.length === 1 && mirrored[0]!.name === "mb" && mirrored[0]!.session === s.bEnv.HC_SESSION,
          `A's hc machines: ${JSON.stringify(await hcRows())}`,
        )
        const ssh = await fs.readFile(s.log, "utf8")
        expect(ssh.includes(`HC_SESSION=${s.bEnv.HC_SESSION} exec`), `hc's own dial is not in the ssh log: ${ssh}`)
        const environments = (JSON.parse(await s.okA(["environment", "ls"])) as { data: Array<EnvironmentView> }).data
        const hc = environments[0]?.runtimes?.find((r) => r.runtime === "hc")
        const hcHere = environments[0]?.here?.find((r) => r.runtime === "hc")
        expect(
          hc?.status === "online" && hcHere?.visible === true && hcHere.as === "mb",
          `environment ls: ${JSON.stringify(environments)}`,
        )

        const id8 = await s.run("msix")

        const bRow = (JSON.parse(await s.okB(["ls"])) as { data: Array<Listed> }).data.find((r) => r.sessionId === id8)

        expect(bRow?.runtime === "hc", `B's row: ${JSON.stringify(bRow)}`)

        const shown = async () =>
          (JSON.parse(await s!.okA(["ls"])) as { data: Array<Listed> }).data.find(
            (r) => r.environmentId === s!.bId && r.sessionId === id8,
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
        const byLabel = await s.hcA("ls", "--json", "--label", `vibest.session=${bRow!.sessionId}`)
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
              bRow!.sessionId!,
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
        const unrepaired = await shown()
        expect(
          unrepaired?.terminal?.environmentId === s.bId &&
            unrepaired.terminal.target.address?.startsWith("mb") !== true,
          `ls after hc machine rm: ${JSON.stringify(unrepaired)}`,
        )
        const got = (JSON.parse(await s.okA(["result", id8, "--environment", s.bId])) as { session: Listed }).session
        expect(
          got.terminal?.environmentId === s.bId && got.terminal.target.address?.startsWith("mb") !== true,
          `result after hc machine rm: ${JSON.stringify(got)}`,
        )
        expect(!(await hcRows()).some((m) => m.id === core), `ls or result repaired: ${JSON.stringify(await hcRows())}`)
        await s.run("mten")
        expect(
          (await hcRows()).some((m) => m.id === core && m.name === "mb"),
          `A's hc after the run repaired it: ${JSON.stringify(await hcRows())}`,
        )
        const repaired = await shown()
        expect(
          repaired?.terminal?.target.address?.startsWith("mb/t") === true,
          `ls after the run repaired it: ${JSON.stringify(repaired)}`,
        )
        const dialsAfter = (await fs.readFile(s.log, "utf8")).split("\n").filter((l) => l.includes("vibest connect"))
        expect(dialsAfter.length === dials, "vibest reconnected to repair")

        expect((await s.hcA("machine", "rename", "mb", "vps")).code === 0, "hc machine rename mb vps")
        const removed = JSON.parse(await s.okA(["environment", "rm", s.bId])) as { notes: Array<unknown> }
        expect(removed.notes.length === 0, `environment rm notes: ${JSON.stringify(removed)}`)
        expect(
          !(await hcRows()).some((m) => m.id === core),
          `A's hc after machine rm: ${JSON.stringify(await hcRows())}`,
        )
        const again = await s.okA(["environment", "add", "mb", "b-host"])
        expect(again.includes("hc: added mb"), `environment add again: ${again}`)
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

export default { source: import.meta.filename, checks }
