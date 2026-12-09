import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import {
  ask,
  claudeEnv,
  creatorIn,
  envArgs,
  fakeAnthropic,
  fakeOpenAI,
  heldModel,
  piDir,
  subagentFolder,
  type Step,
} from "../fake-model.ts"
import { needs, replyOf, binary, expect, row, runId, until, vibestd } from "../world.ts"
import { dropHerdrSession, project as newRepository } from "./inbox.ts"

type Info = { directory: string; preferences: string; notes: string; memory: string; artifacts: string }

const filesExecution =
  (results: Record<string, Array<string>>, names: { write: string; read: string; path: string; bash: string }) =>
  (who: string, dir: string, done: number, last: string | undefined, creator?: string): Step => {
    if (last !== undefined) (results[who] ??= []).push(last)
    const file = path.join(dir, "artifacts", `${who}.md`)

    if (done === 0) return { tool: names.write, input: { [names.path]: file, content: `${who}-wrote\n` } }

    if (done === 1) return { tool: names.read, input: { [names.path]: file } }

    if (creator !== undefined)
      return { tool: names.bash, input: { command: `${binary} send ${creator} -- 'done-${who}'` } }

    return `done-${who}`
  }

const checks: ReadonlyArray<Check> = [
  {
    id: "P8",
    title:
      "a Pi entry session, a Pi subagent and a Claude subagent (fake models) each write and read artifacts/<who>.md in the project folder without a permission prompt, and sessions receive bootstrapped or curated memory/MEMORY.md without unindexed topic bodies",
    run: async (w) => {
      needs("pi", "herdr", "claude")
      const results: Record<string, Array<string>> = {}
      const dirs: Record<string, string> = {}
      const systems: Record<string, string> = {}

      const pi = fakeOpenAI(
        filesExecution(results, { write: "write", read: "read", path: "path", bash: "bash" }),
        dirs,
        systems,
      )

      const claudeExecution = filesExecution(results, {
        write: "Write",
        read: "Read",
        path: "file_path",
        bash: "Bash",
      })

      const claude = fakeAnthropic((r) => {
        const dir = subagentFolder(r.system)

        if (r.tools.length === 0 || dir === undefined || r.results.length > 2) return "ok"
        dirs.claude = dir
        systems.claude = r.system
        const last = r.results.at(-1)

        return claudeExecution(
          "claude",
          dir,
          r.results.length,
          last === undefined ? undefined : JSON.stringify(last.content),
          creatorIn(r.system),
        )
      })

      const session = `${w.herdrSession}-files`

      try {
        const repo = await newRepository(w, "files")
        const env = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-files", pi.url)}`
        await w.freshServer()
        await w.ok(["api", "project.open", "--directory", repo], { cwd: repo })
        const info = await w.api<Info>("/api/project/current", repo)
        await fs.mkdir(info.memory, { recursive: true })
        await fs.writeFile(
          path.join(info.memory, "legacy.md"),
          "---\nname: legacy\ndescription: bootstrapped-summary-p8\n---\nLEGACY_TOPIC_BODY_P8\n",
        )
        await w.startEntry({
          harness: "pi",
          session,
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: env.slice("PI_CODING_AGENT_DIR=".length) },
          timeoutMs: 60_000,
        })
        expect(
          (await fs.readFile(path.join(info.memory, "MEMORY.md"), "utf8")) ===
            "- memory/legacy.md — bootstrapped-summary-p8\n",
          "entry launch did not bootstrap memory/MEMORY.md",
        )
        await fs.writeFile(path.join(info.memory, "MEMORY.md"), "- memory/curated.md — curated-index-entry-p8\n")
        await fs.writeFile(path.join(info.memory, "curated.md"), "CURATED_TOPIC_BODY_P8\n")
        await fs.writeFile(path.join(info.memory, "unindexed.md"), "UNINDEXED_SUMMARY_P8\nUNINDEXED_BODY_P8\n")

        const run = async (args: ReadonlyArray<string>) =>
          await runId(w, [...args, "--runtime-session", session, "--", "Work in the project folder."], {
            cwd: repo,
            timeoutMs: 60_000,
          })

        const subs = {
          pi: await run(["pi", "--env", env]),
          claude: await run(["claude", ...envArgs(await claudeEnv(w, "files", claude.url))]),
        }

        const answered = (who: string) => (results[who]?.length ?? 0) >= 2

        for (const who of ["pi", "claude", "main"])
          await until(`the ${who} agent's execution on the folder`, () => answered(who), 180_000).catch(
            async (e: Error) => {
              const read =
                who === "main" ? undefined : await w.vibest(["read", subs[who as "pi" | "claude"]], { cwd: repo })

              throw new Error(
                `${e.message}; tool results ${JSON.stringify(results)}; folders ${JSON.stringify(dirs)}${read ? `; its screen:\n${read.stdout}` : ""}`,
              )
            },
          )

        const entryId = (
          await w
            .json<{ data: Array<{ sessionId: string; agent: string }> }>(["list"], { cwd: repo })
            .then((l) => l.data)
        ).find((e) => e.agent === "coordinator")?.sessionId

        const own = path.join(
          w.vibestHome,
          "projects",
          row<{ p: string }>(w, "SELECT project_id AS p FROM session WHERE id = ?", entryId ?? "")?.p ?? "",
        )

        expect(
          (systems.main ?? "").includes("# Project memory") &&
            (systems.main ?? "").includes("- memory/legacy.md — bootstrapped-summary-p8") &&
            !(systems.main ?? "").includes("LEGACY_TOPIC_BODY_P8"),
          `main system prompt memory: ${systems.main}`,
        )

        for (const sub of ["pi", "claude"] as const) {
          const sys = systems[sub] ?? ""
          expect(
            sys.includes("# Project memory") && sys.includes("- memory/curated.md — curated-index-entry-p8"),
            `${sub} system prompt missing curated MEMORY.md: ${sys}`,
          )

          for (const excluded of [
            "CURATED_TOPIC_BODY_P8",
            "UNINDEXED_SUMMARY_P8",
            "UNINDEXED_BODY_P8",
            "unindexed.md",
            "bootstrapped-summary-p8",
            "LEGACY_TOPIC_BODY_P8",
          ])
            expect(!sys.includes(excluded), `${sub} system prompt leaked ${excluded}`)
        }

        for (const who of ["pi", "claude", "main"]) {
          expect(dirs[who] === own, `${who}'s system prompt names ${dirs[who]}, not ${own}`)
          const [, read] = results[who]!
          expect(read!.includes(`${who}-wrote`), `${who} read back: ${read}`)
          expect(
            (await fs.readFile(path.join(own, "artifacts", `${who}.md`), "utf8")) === `${who}-wrote\n`,
            `artifacts/${who}.md`,
          )
        }
      } finally {
        pi.stop()
        claude.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "P7",
    title:
      "a moved checkout: vibest api project.move --from <old directory> --directory <new directory> keeps the project id, its repository path, memory and sessions at the new place, and repairs the worktree vibest run made; an unknown old directory is refused",
    run: async (w) => {
      needs("pi", "herdr")

      const sh = async (cwd: string, ...argv: Array<string>) => {
        const r = await w.run(cwd, argv)
        expect(r.code === 0, `${argv.join(" ")}: ${r.stderr}`)

        return r.stdout.trim()
      }

      const before = path.join(w.root, "p7", "repo")
      await fs.mkdir(before, { recursive: true })
      await sh(before, "git", "init", "-q", "-b", "main")
      await sh(before, "git", "commit", "-q", "--allow-empty", "-m", "init")
      await sh(before, "git", "remote", "add", "origin", "git@example.com:e2e/p7.git")
      const old = await fs.realpath(before)
      await w.ok(["server", "start"])
      await w.ok(["api", "project.open", "--directory", old], { cwd: old })
      const info = await w.api<Info>("/api/project/current", old)
      await fs.mkdir(info.memory, { recursive: true })
      await fs.writeFile(path.join(info.memory, "a.md"), "kept across the move\n")
      const project = row<{ id: string }>(w, "SELECT project_id AS id FROM project_repository WHERE path = ?", old)
      expect(project !== undefined, `no project_repository row for ${old}`)
      const model = heldModel()
      model.release()
      const session = `${w.herdrSession}-p7`
      let vibestOwnWorktree = ""

      try {
        await w.freshServer()
        await w.entry({ cwd: old, session })
        const pi = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-p7", model.url)}`

        const id = await runId(w, ["pi", "--runtime-session", session, "--env", pi, "--", ask("p7")], {
          cwd: old,
          timeoutMs: 90_000,
        })

        await until("the subagent's answer", async () => (await replyOf(w, id, old)).includes("done-p7"), 90_000)
        vibestOwnWorktree = row<{ d: string }>(w, "SELECT directory AS d FROM session WHERE id = ?", id)?.d ?? ""
        expect(vibestOwnWorktree.startsWith(w.vibestHome), `vibest run made no worktree: ${vibestOwnWorktree}`)
        await w.ok(["archive", id, "--keep-worktree"], { cwd: old, timeoutMs: 60_000 })
      } finally {
        model.stop()
        await dropHerdrSession(w, session)
      }

      await fs.rename(old, path.join(w.root, "p7", "moved"))
      const moved = await fs.realpath(path.join(w.root, "p7", "moved"))

      const unknown = await w.vibest(
        ["api", "project.move", "--from", path.join(w.root, "p7", "nowhere"), "--directory", moved],
        { cwd: moved },
      )

      expect(
        unknown.code !== 0 && unknown.stderr.includes("no project is recorded at"),
        `project.move of an unknown directory: ${unknown.code} ${unknown.stderr}${unknown.stdout}`,
      )
      const done = await w.vibest(["api", "project.move", "--from", old, "--directory", moved], { cwd: moved })
      expect(done.code === 0, `project.move: ${done.code} ${done.stderr}`)
      expect(
        (JSON.parse(done.stdout) as { manual: Array<string> }).manual.length === 0,
        `vibest's own worktree was left to the user: ${done.stdout}`,
      )
      const again = await w.vibest(["api", "project.move", "--from", old, "--directory", moved], { cwd: moved })
      expect(
        again.code !== 0 && again.stderr.includes("no project is recorded at"),
        `a second project.move: ${again.code} ${again.stderr}${again.stdout}`,
      )
      const after = row<{ id: string }>(w, "SELECT project_id AS id FROM project_repository WHERE path = ?", moved)
      expect(after?.id === project!.id, `the project at ${moved} is ${after?.id}, was ${project!.id}`)
      expect(
        row<{ d: string }>(w, "SELECT directory AS d FROM project WHERE id = ?", project!.id)?.d === moved,
        "project.directory is not the new place",
      )
      const now = await w.api<Info>("/api/project/current", moved)
      expect(now.directory === info.directory, `the project folder is now ${now.directory}, was ${info.directory}`)
      const listed = (await w.json<{ data: Array<{ worktree: string }> }>(["list", "--stopped"], { cwd: moved })).data
      expect(
        listed.some((s) => s.worktree === moved),
        `no session at the new place: ${JSON.stringify(listed)}`,
      )
      const kept = await fs.readFile(path.join(now.memory, "a.md"), "utf8")
      expect(kept.includes("kept across the move"), `memory after the move: ${kept}`)
      await sh(vibestOwnWorktree, "git", "status", "--short")
    },
  },

  {
    id: "S37",
    title:
      "vibest list outside any repository lists every project's sessions (the global view), and from a git repository that is no project answers ProjectNotFound, without the CLI running git",
    run: async (w) => {
      needs("pi", "herdr", "git")
      await w.startEntry({ harness: "pi", env: { PI_CODING_AGENT_DIR: w.config.pi } })
      const outside = await fs.mkdtemp(path.join(w.root, "outside-"))
      const log = path.join(w.root, "git-calls")
      const shim = path.join(w.root, "git-shim")
      await fs.mkdir(shim)
      await fs.writeFile(
        path.join(shim, "git"),
        `#!/bin/sh\necho "$@" >> '${log}'\nexec '${Bun.which("git")}' "$@"\n`,
        { mode: 0o755 },
      )
      const env = { PATH: `${shim}:${w.env().PATH}` }

      const listed = (JSON.parse(await w.ok(["list"], { cwd: outside, env })) as { data: Array<{ agent: string }> })
        .data

      expect(
        listed.some((row) => row.agent === "coordinator"),
        `list outside a project: ${JSON.stringify(listed)}`,
      )
      expect((await fs.readFile(log, "utf8").catch(() => "")) === "", "list ran git")
      const repo = path.join(w.root, "no-project")
      await fs.mkdir(repo)
      const init = await w.run(repo, ["git", "init", "-q", "-b", "main"])
      expect(init.code === 0, init.stderr)
      const none = await w.vibest(["list"], { cwd: repo, env })
      expect(
        none.code !== 0 && none.stderr.includes("ProjectNotFound"),
        `list in a repository that is no project: ${none.stderr}${none.stdout}`,
      )
    },
  },
  {
    id: "P14",
    title:
      "only opening registers a Project: issue.*, attention.*, list --issue, session.link and session.unlink, automation.create and project.locate from a git repository that is no Project answer ProjectNotFound and record nothing; after project.open the same issue.list works",
    run: async (w) => {
      needs("git")
      await w.ok(["server", "start"])
      const repo = await newRepository(w, "p14-no-project")
      const cwd = { cwd: repo }
      const projects = () => row<{ n: number }>(w, "SELECT COUNT(*) AS n FROM project")?.n ?? 0
      const before = projects()

      const linkPair = '{"spec":{"_tag":"Mutual","sessions":[{"sessionId":"ses_a"},{"sessionId":"ses_b"}]}}'

      const calls: ReadonlyArray<ReadonlyArray<string>> = [
        ["api", "issue.create", "--title", "x"],
        ["api", "issue.update", "--issue-id", "1", "--status", "done"],
        ["api", "issue.list"],
        ["api", "issue.get", "--issue-id", "1"],
        ["api", "attention.open", "--summary", "x"],
        ["api", "attention.reply", "--attention-id", "att_x", "--message", "hi"],
        ["api", "attention.resolve", "--id", "att_x"],
        ["api", "attention.list"],
        ["list", "--issue", "1"],
        ["api", "session.link", "--data", linkPair],
        ["api", "session.unlink", "--data", linkPair],
        [
          "api",
          "automation.create",
          "--name",
          "p14",
          "--data",
          JSON.stringify({
            trigger: { type: "every", every: "1 hour" },
            action: { type: "code", code: "return null" },
          }),
        ],
      ]

      for (const argv of calls) {
        const ran = await w.vibest(argv, cwd)
        expect(
          ran.code !== 0 && ran.stderr.includes("ProjectNotFound") && ran.stderr.includes("run vibest in its folder"),
          `vibest ${argv.join(" ")} in a repository that is no project: ${ran.code} ${ran.stderr}${ran.stdout}`,
        )
      }

      const located = (await vibestd(
        w,
        repo,
        "GET",
        `/api/project/location?directory=${encodeURIComponent(repo)}`,
      )) as {
        error?: { _tag?: string }
      }

      expect(located.error?._tag === "ProjectNotFound", `project.locate: ${JSON.stringify(located)}`)

      expect(projects() === before, `a project was recorded: ${projects()} projects, were ${before}`)
      await w.ok(["api", "project.open", "--directory", repo], cwd)
      expect(projects() === before + 1, `project.open recorded ${projects() - before} projects`)
      expect(
        (await w.json<{ data: Array<unknown> }>(["api", "issue.list"], cwd)).data.length === 0,
        "issue.list after project.open",
      )
    },
  },
  {
    id: "P9",
    title:
      "vibest api project.create through vibestd: absolute --directory and --from; an agent is refused; a non-empty target is left untouched",
    run: async (w) => {
      const root = path.join(w.root, "p9")
      const cwd = path.join(root, "work")
      await fs.mkdir(cwd, { recursive: true })

      for (const name of ["a", "b"]) {
        const dir = path.join(root, name)
        await fs.mkdir(dir)

        for (const argv of [
          ["git", "init", "-q", "-b", "main"],
          ["git", "add", "f"],
          ["git", "commit", "-q", "-m", "f"],
        ]) {
          if (argv[1] === "add") await fs.writeFile(path.join(dir, "f"), "x\n")
          const ran = await w.run(dir, argv)
          expect(ran.code === 0, `${name} ${argv.join(" ")}: ${ran.stderr}`)
        }
      }

      const created = await w.json<{ directory: string; folders: Array<{ name: string }> }>(
        [
          "api",
          "project.create",
          "--directory",
          path.join(cwd, "combo"),
          "--from",
          path.join(root, "a"),
          "--from",
          path.join(root, "b"),
        ],
        { cwd },
      )

      expect((await fs.realpath(created.directory)) === (await fs.realpath(path.join(cwd, "combo"))), created.directory)
      expect(created.folders.map((folder) => folder.name).join(",") === "a,b", JSON.stringify(created.folders))

      await w.entry()

      const agent = await w.viaEntry([
        "api",
        "project.create",
        "--directory",
        path.join(cwd, "agent"),
        "--from",
        path.join(root, "a"),
      ])

      expect(agent.code !== 0 && agent.stdout.includes("only the user runs project.create"), agent.stdout)
      expect(
        !(await fs.stat(path.join(cwd, "agent")).then(
          () => true,
          () => false,
        )),
        "an agent created a project",
      )
      const full = path.join(cwd, "full")
      await fs.mkdir(full)
      await fs.writeFile(path.join(full, "keep"), "keep\n")

      const refused = await w.vibest(["api", "project.create", "--directory", full, "--from", path.join(root, "a")], {
        cwd,
      })

      expect(refused.code !== 0 && refused.stderr.includes("not empty"), refused.stderr)
      expect((await fs.readFile(path.join(full, "keep"), "utf8")) === "keep\n", "the non-empty target was touched")
    },
  },
  {
    id: "P15",
    title:
      "every call names its project by id: issue.list in each of two projects lists only that project's issues, issue.list outside any repository lists both (the global view), a page at a time with --limit and --cursor, and issue.create outside any repository is refused",
    run: async (w) => {
      needs("git")
      await w.ok(["server", "start"])
      const outside = await fs.mkdtemp(path.join(w.root, "p15-outside-"))
      const created: Array<string> = []

      for (const name of ["p15-a", "p15-b"]) {
        const repo = await newRepository(w, name)
        await w.ok(["api", "project.open", "--directory", repo], { cwd: repo })
        const issue = await w.json<{ id: string }>(["api", "issue.create", "--title", name], { cwd: repo })
        const own = (await w.json<{ data: Array<{ id: string }> }>(["api", "issue.list"], { cwd: repo })).data
        expect(own.map((i) => i.id).join() === issue.id, `issue.list in ${name}: ${JSON.stringify(own)}`)
        created.push(issue.id)
      }

      type Page = { data: Array<{ id: string }>; cursor: { next?: string } }

      const first = await w.json<Page>(["api", "issue.list", "--limit", "1"], { cwd: outside })
      expect(first.data.length === 1 && first.cursor.next !== undefined, `the first page: ${JSON.stringify(first)}`)

      const second = await w.json<Page>(["api", "issue.list", "--limit", "1", "--cursor", first.cursor.next!], {
        cwd: outside,
      })

      const seen = [...first.data, ...second.data].map((i) => i.id)
      expect(
        created.every((id) => seen.includes(id)) && new Set(seen).size === seen.length,
        `two pages outside any repository: ${JSON.stringify(seen)}, created ${created}`,
      )

      const refused = await w.vibest(["api", "issue.create", "--title", "nowhere"], { cwd: outside })
      expect(
        refused.code !== 0 && refused.stderr.includes("acts on a project"),
        `issue.create outside any repository: ${refused.code} ${refused.stderr}${refused.stdout}`,
      )
    },
  },
  {
    id: "P12",
    title:
      "vibest api project.archive hides a project from project.list (--all shows it with archivedAt) and keeps its project folder; vibest in its directory brings it back; a live session refuses the archive until --force archives it",
    run: async (w) => {
      needs("pi", "herdr")

      type Listed = Array<{ id: string; directory: string; archivedAt: number | null }>

      const repo = await fs.realpath(await newRepository(w, "p12"))
      await w.ok(["server", "start"])
      await w.ok(["api", "project.open", "--directory", repo], { cwd: repo })
      const info = await w.api<Info>("/api/project/current", repo)
      await fs.mkdir(info.memory, { recursive: true })
      await fs.writeFile(path.join(info.memory, "kept.md"), "kept across the archive\n")

      const [project] = (await w.json<{ data: Listed }>(["api", "project.list"])).data.filter(
        (p) => p.directory === repo,
      )

      expect(project !== undefined, "project.list does not show the new project")

      const archived = await w.json<{ id: string; archivedSessions: Array<string> }>(
        ["api", "project.archive", "--project-id", project!.id],
        { cwd: repo },
      )

      expect(archived.id === project!.id, JSON.stringify(archived))
      expect(
        !(await w.json<{ data: Listed }>(["api", "project.list"])).data.some((p) => p.id === project!.id),
        "archived project listed",
      )

      const all = (await w.json<{ data: Listed }>(["api", "project.list", "--all"])).data.find(
        (p) => p.id === project!.id,
      )

      expect(all !== undefined && all.archivedAt !== null, `project.list --all: ${JSON.stringify(all)}`)
      expect(
        (await fs.readFile(path.join(info.memory, "kept.md"), "utf8")) === "kept across the archive\n",
        "the project folder changed",
      )

      const session = `${w.herdrSession}-p12`

      try {
        await w.entry({ cwd: repo, session })
        const back = (await w.json<{ data: Listed }>(["api", "project.list"])).data.find((p) => p.id === project!.id)
        expect(back?.archivedAt === null, `vibest in the directory did not bring it back: ${JSON.stringify(back)}`)

        const refused = await w.vibest(["api", "project.archive", "--project-id", project!.id], { cwd: repo })
        expect(
          refused.code !== 0 && refused.stderr.includes("live sessions"),
          `archive with a live session: ${refused.code} ${refused.stderr}`,
        )

        const forced = await w.json<{ archivedSessions: Array<string> }>(
          ["api", "project.archive", "--project-id", project!.id, "--force"],
          {
            cwd: repo,
            timeoutMs: 60_000,
          },
        )

        expect(forced.archivedSessions.length === 1, JSON.stringify(forced))
        expect(
          !(await w.json<{ data: Listed }>(["api", "project.list"])).data.some((p) => p.id === project!.id),
          "forced archive listed",
        )
      } finally {
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "P13",
    title:
      "P13 vibest works in a repository whose path has non-ASCII characters: project.open records that path, and an issue created there is listed there",
    run: async (w) => {
      const repo = await newRepository(w, path.join("p13", "项目 café 🙂"))

      const added = await w.json<{ projectId: string; directory: string }>(
        ["api", "project.open", "--directory", repo],
        {
          cwd: repo,
        },
      )

      expect(
        added.directory === repo,
        `project.open recorded ${JSON.stringify(added.directory)}, not ${JSON.stringify(repo)}`,
      )

      const listed = (
        await w.json<{ data: Array<{ id: string; directory: string }> }>(["api", "project.list"])
      ).data.find((p) => p.id === added.projectId)

      expect(listed?.directory === repo, `project.list: ${JSON.stringify(listed)}`)

      const created = await w.json<{ id: string }>(["api", "issue.create", "--title", "non-ASCII path"], { cwd: repo })
      const issues = (await w.json<{ data: Array<{ id: string }> }>(["api", "issue.list"], { cwd: repo })).data
      expect(
        issues.some((issue) => issue.id === created.id),
        `issue.list in the same repository: ${JSON.stringify(issues)}`,
      )
    },
  },
]

export default checks
