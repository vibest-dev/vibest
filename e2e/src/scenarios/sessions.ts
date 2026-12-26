import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import {
  ask,
  creatorIn,
  entryRunMessage,
  heldModel,
  nextEntryRun,
  reply,
  sseHeaders,
  text,
  toolCall,
  type Message,
} from "../fake-model.ts"
import { alive, expect, row, runId, until, type World } from "../world.ts"
import { piShadow } from "../world/shadow.ts"
import actors from "./actors.ts"
import { piProject } from "./exits.ts"
import handoff from "./handoff.ts"
import sessionStop from "./session-stop.ts"

type ListedGit =
  | { type: "known"; branch: string; pushed: boolean; saved: boolean; why: string }
  | { type: "unknown"; error: string }

type Listed = {
  sessionId: string
  title: string
  agent: string
  harness: string
  provider: string | null
  model: string | null
  state: string
  terminal: { runtime: string; target: { session?: string; pane?: string } } | null
  directory: string
  execution: { outcome: string | null; summary: string } | null
}

type Removed = {
  processes: string
  pane: string
  worktree: string
  path: string
  branches: Array<{ repository: string; branch: string }>
  reasons: Array<string>
}

type Project = Awaited<ReturnType<typeof piProject>>

const ls = async (w: World, p: Project, all = false) =>
  (await w.json<{ data: Array<Listed> }>(all ? ["ls", "--stopped"] : ["ls"], { cwd: p.repo, env: p.env })).data

const resultOf = (w: World, p: Project, id: string) =>
  w.json<{
    session: { sessionId: string }
    reply: { executionId: number; outcome: string; text: string | null } | null
  }>(["result", id], {
    cwd: p.repo,
    env: p.env,
  })

const gitOf = async (w: World, p: Project, id: string) =>
  (
    await w.json<Record<string, { git: ListedGit | null }>>(["api", "session.status"], {
      cwd: p.repo,
      env: p.env,
    })
  )[id]?.git

const answered = async (w: World, p: Project, id: string, task: string) =>
  until(
    `the reply of ${task}`,
    async () => ((await resultOf(w, p, id)).reply?.text ?? "").includes(`done-${task}`),
    90_000,
  )

const exists = (file: string) =>
  fs.stat(file).then(
    () => true,
    () => false,
  )

const git = async (w: World, cwd: string, ...args: Array<string>) => {
  const r = await w.run(cwd, ["git", ...args])
  expect(r.code === 0, `git ${args.join(" ")} in ${cwd}: ${r.stderr}`)

  return r.stdout.trim()
}

const archive = async (w: World, p: Project, id: string, ...flags: Array<string>) =>
  JSON.parse(await w.ok(["archive", id, ...flags], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })) as Removed

const childRunModel = (child: string, flags: string) => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))
      const reports = creatorIn(system) !== undefined
      const last = messages.at(-1)

      const answer =
        reports && last?.role === "user" && text(last).includes("run-child")
          ? toolCall("call-run", "bash", { command: `vibest run --harness pi ${flags} -- '${ask(child)}'` })
          : reply(text(last).includes(`done-${child}`) ? `done-${child}\nstatus: completed` : "ok")

      return new Response(answer, { headers: sseHeaders })
    },
  })

  return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

const fileReadingModel = () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const last = messages.at(-1)
      const attached = /<attachment>([^<]+)<\/attachment>/.exec(text(last))?.[1]
      const word = /s57-word-(\w+)/.exec(text(last))?.[1]

      const answer =
        last?.role === "user" && attached !== undefined
          ? toolCall("call-read", "bash", { command: `cat ${attached}` })
          : last?.role === "tool" && word !== undefined
            ? reply(`done-s57 ${word}\nstatus: completed`)
            : reply("ok")

      return new Response(answer, { headers: sseHeaders })
    },
  })

  return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

const filesPlugin = (out: string) => `import fs from "node:fs"
import { Plugin } from "@vibest/plugin"
export default Plugin.define({
  id: "see-files",
  setup: async (ctx) => {
    await ctx.session.hook("start.before", ({ prompt, files }) => {
      const contents = files.map((file) => fs.readFileSync(file, "utf8"))
      fs.appendFileSync(${JSON.stringify(out)}, JSON.stringify({ prompt, files, contents }) + "\\n")
    })
  },
})
`

const checks: ReadonlyArray<Check> = [
  {
    id: "S1",
    title:
      "vibest run --harness pi --title --provider --model --env --runtime-session starts a Pi subagent in a new detached worktree of the repository at its HEAD, in that herdr session, on that provider and model, the --env value not stored; --worktree and --split run a second one in the same worktree in a split pane",
    run: async (w) => {
      const p = await piProject(w, "s1")
      const second = heldModel()

      try {
        p.model.release()
        second.release()
        const session = `${w.herdrSession}-s1`

        const subDir = await piShadow(path.join(w.root, "pi-s1-sub"), w.profile, {
          fake: { baseUrl: p.model.url },
          second: { baseUrl: second.url, models: ["m2"] },
        })

        const env = `PI_CODING_AGENT_DIR=${subDir}`

        const run = async (task: string, ...flags: Array<string>) =>
          await runId(
            w,
            { harness: "pi", flags: ["--env", env, ...flags], prompt: ask(task) },
            {
              cwd: p.repo,
              env: p.env,
              timeoutMs: 90_000,
            },
          )

        const a = await run(
          "s1",
          "--runtime-session",
          session,
          "--title",
          "s1 title",
          "--provider",
          "second",
          "--model",
          "m2",
        )

        await answered(w, p, a, "s1")
        expect(second.asked("s1") > 0 && p.model.asked("s1") === 0, "the execution did not run on provider second")
        const entry = (await ls(w, p)).find((e) => e.sessionId === a)
        expect(
          entry !== undefined &&
            entry.title === "s1 title" &&
            entry.harness === "pi" &&
            entry.provider === "second" &&
            entry.model === "m2" &&
            entry.terminal?.target.session === session,
          `ls: ${JSON.stringify(entry)}`,
        )
        const worktree = await fs.realpath(entry!.directory)
        expect(worktree !== p.repo && !worktree.startsWith(`${p.repo}/`), `worktree ${worktree}`)
        expect(
          (await git(w, p.repo, "worktree", "list", "--porcelain")).includes(`worktree ${worktree}`),
          `${worktree} is not a worktree of ${p.repo}`,
        )
        expect(
          (await git(w, worktree, "rev-parse", "HEAD")) === (await git(w, p.repo, "rev-parse", "HEAD")),
          "the worktree is not at the repository's HEAD",
        )
        const branch = await w.run(worktree, ["git", "symbolic-ref", "-q", "HEAD"])
        expect(branch.code !== 0, `the worktree is on ${branch.stdout.trim()}, not detached`)

        for (const file of ["vibest.db", "vibest.db-wal"]) {
          const bytes = await fs.readFile(path.join(w.vibestHome, file), "latin1").catch(() => "")
          expect(!bytes.includes(subDir), `${file} stores the --env value`)
        }

        const b = await run("s1both", "--worktree", a, "--split", a)
        await answered(w, p, b, "s1both")
        const both = (await ls(w, p)).find((e) => e.sessionId === b)
        expect(
          both !== undefined &&
            (await fs.realpath(both.directory)) === worktree &&
            both.terminal?.target.session === session &&
            both.terminal?.target.pane !== entry!.terminal?.target.pane,
          `both: ${JSON.stringify(both)}, first: ${JSON.stringify(entry)}`,
        )
      } finally {
        second.stop()
        await p.close()
      }
    },
  },
  {
    id: "S5",
    title:
      "vibest result has no reply before a subagent's first execution ends and then holds its reply; vibest status names the running vibestd; vibest ls lists the root session and the subagent with its latest reply; a worktree removed from outside leaves every session listed, that session's git status unknown and the other complete; after archive only vibest ls --stopped lists it, archived",
    run: async (w) => {
      const p = await piProject(w, "s5")

      try {
        const a = await p.runSub("s5")
        await until("the subagent's execution at the model", () => p.model.held() > 0, 60_000)
        const before = await resultOf(w, p, a)
        expect(
          before.session.sessionId === a && before.reply === null,
          `result before the execution ended: ${JSON.stringify(before)}`,
        )
        p.model.release()
        await answered(w, p, a, "s5")
        const after = await resultOf(w, p, a)

        const projected = row<{ reply: string | null; reported: string | null }>(
          w,
          `SELECT t.reply, e.data ->> '$.reply' AS reported FROM execution t
            JOIN event e ON e.aggregate_id = t.session_id AND e.type = 'session.execution.completed.1' AND e.data ->> '$.executionId' = t.id
            WHERE t.session_id = ? AND t.outcome = 'completed'`,
          a,
        )

        expect(
          projected?.reply?.includes("done-s5") === true &&
            projected.reply === projected.reported &&
            after.reply?.text === projected.reply &&
            after.reply.outcome === "completed",
          `execution.reply: ${JSON.stringify(projected)}, vibest result: ${JSON.stringify(after.reply)}`,
        )

        const status = await w.json<{ server: { pid: number } | null }>(["status"], {
          cwd: p.repo,
          env: p.env,
        })

        expect(status.server?.pid === (await w.serverPid()), `status: ${JSON.stringify(status)}`)
        await until("the subagent idle", () => p.idle(a), 30_000)
        const listed = await ls(w, p)
        const sub = listed.find((e) => e.sessionId === a)
        expect(
          listed.some((e) => e.agent === "coordinator") &&
            sub !== undefined &&
            sub.execution?.summary.includes("done-s5") === true,
          `ls: ${JSON.stringify(listed)}`,
        )
        const keptId = await p.runSub("s5kept")
        await answered(w, p, keptId, "s5kept")
        const keptBefore = (await ls(w, p)).find((e) => e.sessionId === keptId)
        expect(
          sub !== undefined &&
            sub.directory !== "" &&
            keptBefore?.directory !== undefined &&
            sub.directory !== keptBefore.directory,
          `worktrees: ${sub?.directory} ${keptBefore?.directory}`,
        )
        await fs.rm(sub!.directory, { recursive: true, force: true })
        const afterGone = await ls(w, p)
        const kept = afterGone.find((e) => e.sessionId === keptId)
        const markedGit = await gitOf(w, p, a)
        const keptGit = await gitOf(w, p, keptId)
        expect(
          afterGone.some((e) => e.agent === "coordinator") &&
            afterGone.some((e) => e.sessionId === a) &&
            markedGit?.type === "unknown" &&
            markedGit.error === "git cannot read it" &&
            keptGit?.type === "known" &&
            keptGit.saved === true &&
            kept?.execution?.summary.includes("done-s5kept") === true,
          `ls after the worktree was removed: ${JSON.stringify(afterGone)}, git ${JSON.stringify([markedGit, keptGit])}`,
        )
        await archive(w, p, a)
        expect(!(await ls(w, p)).some((e) => e.sessionId === a), "ls still lists the archived subagent")
        const gone = (await ls(w, p, true)).find((e) => e.sessionId === a)
        expect(gone !== undefined && gone.state === "archived", `ls --stopped: ${JSON.stringify(gone)}`)
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S6",
    title:
      "vibest archive of a clean subagent closes its pane, its harness process exits and removes the worktree; uncommitted changes and commits on no branch can be recovered from a local ref; a commit on a branch is kept in that branch and the worktree removed; --keep-worktree keeps a clean one; archiving a --worktree session while the first one lives finishes it with the directory kept, and the reconcile after vibestd restarts posts no notice for it",
    run: async (w) => {
      const p = await piProject(w, "s6")

      try {
        p.model.release()

        const ready = async (task: string) => {
          const id = await p.runSub(task)
          await answered(w, p, id, task)
          await until(`${task} idle`, () => p.idle(id), 30_000)

          return { id, worktree: (await ls(w, p)).find((e) => e.sessionId === id)!.directory }
        }

        const clean = await ready("clean")
        const pid = p.pid(clean.id)
        expect(pid !== null && alive(pid), `no live harness pid for ${clean.id}`)
        const out = await archive(w, p, clean.id)
        expect(
          out.processes === "exited" && out.pane === "closed" && out.worktree === "removed",
          `clean: ${JSON.stringify(out)}`,
        )
        expect(!alive(pid!) && !(await exists(clean.worktree)), "clean: the harness or the worktree is still there")

        const dirty = await ready("dirty")
        const ref = `refs/vibest/${dirty.id}`
        const edit = (name: string, data: string) => fs.writeFile(path.join(dirty.worktree, name), data)
        await edit(".gitignore", "private.txt\n")
        await edit("change.txt", "original\n")
        await edit("delete.txt", "remove me\n")
        await git(w, dirty.worktree, "add", "-A")
        await git(w, dirty.worktree, "commit", "-qm", "base")
        const base = await git(w, dirty.worktree, "rev-parse", "HEAD")
        await edit("change.txt", "changed\n")
        await fs.unlink(path.join(dirty.worktree, "delete.txt"))
        await edit("notes.txt", "mine\n")
        await edit("private.txt", "ignored\n")
        const kept = await archive(w, p, dirty.id, "--keep-worktree")
        expect(kept.worktree === "kept" && (await exists(dirty.worktree)), `dirty: ${JSON.stringify(kept)}`)
        const saved = await archive(w, p, dirty.id)
        expect(
          saved.worktree === "removed" &&
            !(await exists(dirty.worktree)) &&
            saved.reasons.includes(`unsaved files are in ${ref}, kept for 90 days`),
          `dirty retry: ${JSON.stringify(saved)}`,
        )
        expect((await git(w, p.repo, "rev-parse", `${ref}^`)) === base, "the snapshot lost its parent")
        const restored = path.join(w.root, "restored")
        await git(w, p.repo, "worktree", "add", restored, ref)
        expect(
          (await fs.readFile(path.join(restored, "change.txt"), "utf8")) === "changed\n" &&
            (await fs.readFile(path.join(restored, "notes.txt"), "utf8")) === "mine\n" &&
            !(await exists(path.join(restored, "delete.txt"))) &&
            !(await exists(path.join(restored, "private.txt"))),
          "the restored worktree did not match the non-ignored files",
        )

        const loose = await ready("loose")

        const old = await w.run(loose.worktree, ["git", "commit", "-q", "--allow-empty", "-m", "loose"], {
          env: { GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z" },
        })

        expect(old.code === 0, old.stderr)
        const head = await git(w, loose.worktree, "rev-parse", "HEAD")
        const looseRef = `refs/vibest/${loose.id}`
        const looseOut = await archive(w, p, loose.id)
        expect(
          looseOut.worktree === "removed" &&
            looseOut.reasons.includes(`unsaved files are in ${looseRef}, kept for 90 days`),
          `commits on no branch: ${JSON.stringify(looseOut)}`,
        )

        const branched = await ready("branched")
        await git(w, branched.worktree, "switch", "-q", "-c", "s6/branched")
        await git(w, branched.worktree, "commit", "-q", "--allow-empty", "-m", "branched")
        const commit = await git(w, branched.worktree, "rev-parse", "HEAD")
        const branchedOut = await archive(w, p, branched.id)
        expect(
          branchedOut.worktree === "removed" && branchedOut.branches.some((b) => b.branch === "s6/branched"),
          `a branch: ${JSON.stringify(branchedOut)}`,
        )
        expect((await git(w, p.repo, "rev-parse", "s6/branched")) === commit, "the branch lost its commit")
        expect(
          (await git(w, p.repo, "rev-parse", `${looseRef}^`)) === head,
          "the next archive lost the old detached commit",
        )
        await git(w, p.repo, "diff", "--exit-code", head, looseRef)

        const asked = await ready("asked")
        const askedOut = await archive(w, p, asked.id, "--keep-worktree")
        expect(
          askedOut.pane === "closed" &&
            askedOut.worktree === "kept" &&
            askedOut.reasons.includes("worktree kept as asked (--keep-worktree)") &&
            (await exists(asked.worktree)),
          `--keep-worktree: ${JSON.stringify(askedOut)}`,
        )

        const implementer = await ready("implementer")
        const reviewer = await p.runSub("reviewer", "--worktree", implementer.id)
        await answered(w, p, reviewer, "reviewer")
        await until("reviewer idle", () => p.idle(reviewer), 30_000)
        const joinedOut = await archive(w, p, reviewer)
        expect(
          joinedOut.pane === "closed" &&
            joinedOut.processes === "exited" &&
            joinedOut.worktree === "kept" &&
            joinedOut.reasons.includes(`worktree kept: session ${implementer.id} still works in it`) &&
            p.exited(reviewer),
          `--worktree: ${JSON.stringify(joinedOut)}`,
        )
        const from = (await p.log()).length
        await w.stopServer()
        await p.startServer()
        await until(
          "the reconcile after the restart",
          async () => /reconcile all: \d+ live sessions/.test((await p.log()).slice(from)),
          30_000,
        )
        expect(p.notices(reviewer, "") === 0, "a notice for the archived --worktree session")
        expect(
          (await ls(w, p)).some((e) => e.sessionId === implementer.id) && (await exists(implementer.worktree)),
          "the implementer or its worktree is gone",
        )
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S9",
    title:
      "with concurrency [{ max: 2 }] in vibest.json and the root session running, two subagents given tasks in one entry execution: both vibest run calls return at once, the first starts and the second waits to start with no terminal (vibest ls shows it waiting for a slot with its harness and runtime) even after the first has replied, and starts once the first is archived; doctor reports the limit and a filtered rule as not supported",
    run: async (w) => {
      const p = await piProject(w, "s9")
      const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

      const subagent = (task: string) =>
        ['"$VIBEST_CLI_PATH"', "run", "--harness", "pi", "--runtime-session", `${w.herdrSession}-s9`, "--", ask(task)]
          .map((word, i) => (i === 0 ? word : quote(word)))
          .join(" ")

      try {
        await fs.writeFile(
          path.join(w.vibestHome, "vibest.json"),
          JSON.stringify({ concurrency: [{ max: 2 }, { agent: "general", max: 5 }] }),
        )
        let doctor = ""
        await until(
          "vibest doctor to report the limit",
          async () =>
            (doctor = (await w.vibest(["doctor"], { cwd: p.repo, env: p.env })).stdout).includes(
              "at most 2 live harness processes in this environment",
            ),
          30_000,
        )
        expect(doctor.includes("rules with harness or agent are not supported yet"), `doctor: ${doctor}`)

        const entry = await w.entryOf(p.repo)
        const run = nextEntryRun()
        const out = path.join(w.root, `entry-run-${run}`)
        const both = `${subagent("one")} && ${subagent("two")}`
        const command = `{ ${both}; } > ${quote(out)} 2>&1; echo $? > ${quote(`${out}.tmp`)} && mv ${quote(`${out}.tmp`)} ${quote(`${out}.exit`)}`
        await w.ok(["send", entry!, "--", entryRunMessage(run, command)], { cwd: p.repo, env: p.env })
        await until("the root session to run both subagents", () => exists(`${out}.exit`), 180_000)
        const started = await fs.readFile(out, "utf8")
        expect((await fs.readFile(`${out}.exit`, "utf8")).trim() === "0", `the runs: ${started}`)
        const [one, two] = [...started.matchAll(/"sessionId":\s*"(ses_[0-9A-Za-z]{26})"/g)].map((m) => m[1]!)
        expect(one !== undefined && two !== undefined, `two runs: ${started}`)

        const listed = async () => (await ls(w, p)) as Array<Listed & { runtime: string }>
        const rowOf = async (id: string) => (await listed()).find((r) => r.sessionId === id)
        await until("the first subagent to work", () => p.model.asked("one") === 1, 90_000)
        await until("the second subagent to wait to start", async () => (await rowOf(two!))?.state === "queued", 30_000)
        const waiting = (await rowOf(two!))!
        expect(waiting.terminal === null, `the waiting subagent already has a terminal: ${JSON.stringify(waiting)}`)
        expect(
          waiting.harness === "pi" && waiting.runtime !== "",
          `the waiting subagent does not show its launch choice: ${JSON.stringify(waiting)}`,
        )
        expect((await rowOf(one!))?.state === "running", "the working subagent is not listed as running")

        p.model.releaseOne()
        await answered(w, p, one!, "one")
        await Bun.sleep(3_000)
        expect((await rowOf(two!))?.state === "queued", "the second subagent started while the first still ran")
        expect(p.model.asked("two") === 0, "the second subagent's task reached the model while the first still ran")

        await w.ok(["archive", one!], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })
        await until("the second subagent to work", () => p.model.asked("two") === 1, 90_000)
        expect((await rowOf(two!))?.state === "running", "the second subagent is not listed as running")
        p.model.release()
        await answered(w, p, two!, "two")
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S9-archived",
    title:
      "a subagent waiting for a slot under concurrency [{ max: 2 }]: vibest archive refuses it with SessionArchiveRefused because its task is queued and leaves it waiting; vibest archive --yes before it ever started ends its task dropped with no notice to anyone, and it never launches, not when the slot frees and not after vibestd restarts",
    run: async (w) => {
      const p = await piProject(w, "s9a")

      try {
        await fs.writeFile(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ concurrency: [{ max: 2 }] }))
        await until(
          "vibest doctor to report the limit",
          async () =>
            (await w.vibest(["doctor"], { cwd: p.repo, env: p.env })).stdout.includes(
              "at most 2 live harness processes in this environment",
            ),
          30_000,
        )

        const sub = (task: string) =>
          runId(
            w,
            { harness: "pi", flags: ["--runtime-session", `${w.herdrSession}-s9a`], prompt: ask(task) },
            {
              cwd: p.repo,
              env: p.env,
              timeoutMs: 90_000,
            },
          )

        const one = await sub("one")
        await until("the first subagent to work", () => p.model.asked("one") === 1, 90_000)
        const two = await sub("two")
        await until(
          "the second subagent to wait to start",
          async () => ((await ls(w, p)) as Array<Listed>).find((r) => r.sessionId === two)?.state === "queued",
          30_000,
        )
        const refused = await w.vibest(["archive", two], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })
        const said = `${refused.stdout}${refused.stderr}`
        expect(
          refused.code !== 0 && said.includes("SessionArchiveRefused") && said.includes("--yes"),
          `archive of a session with a queued task exited ${refused.code}: ${said}`,
        )
        expect(
          ((await ls(w, p)) as Array<Listed>).find((r) => r.sessionId === two)?.state === "queued",
          "the refused archive did not leave the subagent waiting",
        )
        await w.ok(["archive", two, "--yes"], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })

        const task = () =>
          row<{ status: string; sender: string | null }>(
            w,
            "SELECT i.status, i.sender_session_id AS sender FROM inbox i JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id WHERE s.id = ?",
            two,
          )

        const notices = (sender: string) =>
          row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM inbox WHERE recipient_session_id = ? AND sender_type = 'vibest' AND instr(text, ?) > 0 AND instr(text, 'was not delivered') > 0 AND instr(text, ?) > 0",
            sender,
            two,
            ask("two"),
          )?.n ?? 0

        const launches = () =>
          row<{ n: number }>(w, "SELECT count(*) AS n FROM process WHERE session_id = ?", two)?.n ?? 0

        const sender = task()?.sender ?? ""
        expect(sender !== "", `the task of ${two} has no sending session: ${JSON.stringify(task())}`)
        await until("the task to end dropped", () => task()?.status === "dropped", 30_000)

        const settled = (when: string) => {
          expect(task()?.status === "dropped", `${when}: the task is ${JSON.stringify(task())}`)
          expect(notices(sender) === 0, `${when}: ${notices(sender)} notices to the sender`)
          expect(launches() === 0, `${when}: ${two} has ${launches()} processes`)
          expect(p.model.asked("two") === 0, `${when}: the archived task reached the model`)
        }

        settled("after the archive")
        p.model.release()
        await answered(w, p, one, "one")
        await w.ok(["archive", one], { cwd: p.repo, env: p.env, timeoutMs: 60_000 })
        await Bun.sleep(3_000)
        settled("after the slot freed")

        const from = (await p.log()).length
        await w.stopServer()
        await p.startServer()
        await until(
          "the reconcile after the restart",
          async () => /reconcile all: \d+ live sessions/.test((await p.log()).slice(from)),
          30_000,
        )
        await Bun.sleep(3_000)
        settled("after vibestd restarted")
      } finally {
        await p.close()
      }
    },
  },
  {
    id: "S41",
    title:
      "vibest run in a plain terminal is refused and leaves no worktree or pane; a session the root session started runs vibest run and the session it starts records it as its creator",
    run: async (w) => {
      const p = await piProject(w, "s41")
      const subDir = path.join(w.root, "pi-s41-sub")
      const childModel = childRunModel("s41c", `--env PI_CODING_AGENT_DIR=${subDir}`)

      try {
        p.model.release()
        await piShadow(subDir, w.profile, { fake: { baseUrl: childModel.url } })
        const before = await git(w, p.repo, "worktree", "list", "--porcelain")
        const listed = (await ls(w, p)).length
        const refused = await w.vibest(["run", "--harness", "pi", "--", ask("s41x")], { cwd: p.repo, env: p.env })
        const said = `${refused.stdout}${refused.stderr}`
        expect(
          refused.code !== 0 && said.includes("NoCallingSession") && said.includes("run `vibest` in a terminal"),
          `a plain-terminal run exited ${refused.code}: ${said}`,
        )
        expect(
          (await git(w, p.repo, "worktree", "list", "--porcelain")) === before && (await ls(w, p)).length === listed,
          "the refused run left a worktree or a session",
        )

        const a = await runId(
          w,
          {
            harness: "pi",
            flags: ["--runtime-session", `${w.herdrSession}-s41`, "--env", `PI_CODING_AGENT_DIR=${subDir}`],
            prompt: ask("run-child"),
          },
          { cwd: p.repo, env: p.env, timeoutMs: 90_000 },
        )

        const entry = await w.entryOf(p.repo)
        await until(
          "the session the first session started",
          () => row(w, "SELECT id FROM session WHERE parent_session_id = ?", a) !== undefined,
          90_000,
        )
        expect(
          row<{ parent: string }>(w, "SELECT parent_session_id AS parent FROM session WHERE id = ?", a)?.parent ===
            entry,
          `the first session's creator is not the root session ${entry}`,
        )
      } finally {
        childModel.stop()
        await p.close()
      }
    },
  },
  {
    id: "S57",
    title:
      "vibest run --file copies the file into the session's files folder in the project folder and names the copy in an <attachment> tag of the task's envelope, outside the task text; a plugin sees that path in session.start.before files and reads the copy during the hook; the Pi subagent reads the copy and answers with a word from it; archive removes the session's folder",
    run: async (w) => {
      const p = await piProject(w, "s57")
      const model = fileReadingModel()

      try {
        p.model.release()
        const subDir = await piShadow(path.join(w.root, "pi-s57-sub"), w.profile, { fake: { baseUrl: model.url } })
        const seenFile = path.join(w.root, "s57-start-before.jsonl")
        const pluginFile = path.join(w.vibestHome, "plugins", "see-files.ts")
        await fs.mkdir(path.dirname(pluginFile), { recursive: true })
        await fs.writeFile(pluginFile, filesPlugin(seenFile))
        await until("the see-files plugin active", async () => (await w.activePlugins()).includes("see-files"))
        const notes = path.join(w.root, "s57-notes.md")
        await fs.writeFile(notes, "the answer is s57-word-hazel\n")

        const id = await runId(
          w,
          {
            harness: "pi",
            flags: [
              "--runtime-session",
              `${w.herdrSession}-s57`,
              "--env",
              `PI_CODING_AGENT_DIR=${subDir}`,
              "--file",
              notes,
            ],
            prompt: "Read the attached file and answer with its word.",
          },
          { cwd: p.repo, env: p.env, timeoutMs: 90_000 },
        )

        const seen = (await fs.readFile(seenFile, "utf8"))
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { prompt: string; files: Array<string>; contents: Array<string> })
          .find((event) => event.files.length > 0)

        const copy = seen?.files[0] ?? ""
        const folder = path.dirname(path.dirname(copy))
        expect(
          seen !== undefined &&
            seen.files.length === 1 &&
            seen.contents[0] === "the answer is s57-word-hazel\n" &&
            path.isAbsolute(copy) &&
            path.basename(copy) === "s57-notes.md" &&
            folder.endsWith(`/sessions/${id}`) &&
            path.dirname(path.dirname(path.dirname(folder))).endsWith("/projects") &&
            seen.prompt === "Read the attached file and answer with its word." &&
            !seen.prompt.includes("s57-word-hazel"),
          `session.start.before saw ${JSON.stringify(seen)} for ${id}`,
        )
        expect((await fs.readFile(copy, "utf8")) === "the answer is s57-word-hazel\n", `${copy} is not the copy`)
        await until(
          "the subagent's answer from the attached file",
          async () => ((await resultOf(w, p, id)).reply?.text ?? "").includes("done-s57 hazel"),
          90_000,
        )
        expect(await exists(folder), `${folder} is gone while the session runs`)
        await archive(w, p, id)
        expect(!(await exists(folder)), `${folder} is still there after archive`)
      } finally {
        await fs.rm(path.join(w.vibestHome, "plugins", "see-files.ts"), { force: true })
        model.stop()
        await p.close()
      }
    },
  },
]

export default { source: import.meta.filename, checks: [...checks, ...sessionStop, ...handoff, ...actors] }
