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

type Added = { projectId: string; repositories: Array<unknown> }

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
      "a Pi root session, a Pi subagent and a Claude subagent (fake models) each write and read artifacts/<who>.md in the project folder without a permission prompt, and sessions receive bootstrapped or curated memory/MEMORY.md without unindexed topic bodies",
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
        await w.ok(["project", "add"], { cwd: repo })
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

        const run = async (harness: string, flags: ReadonlyArray<string>) =>
          await runId(
            w,
            { harness, flags: [...flags, "--runtime-session", session], prompt: "Work in the project folder." },
            {
              cwd: repo,
              timeoutMs: 60_000,
            },
          )

        const subs = {
          pi: await run("pi", ["--env", env]),
          claude: await run("claude", [...envArgs(await claudeEnv(w, "files", claude.url))]),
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
          await w.json<{ data: Array<{ sessionId: string; agent: string }> }>(["ls"], { cwd: repo }).then((l) => l.data)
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
      "a moved checkout: vibest project move <old directory> keeps the project id, its repository path, memory and sessions at the new place, and repairs the worktree vibest run made; an unknown old directory is refused",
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
      await w.ok(["project", "add"], { cwd: old })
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

        const id = await runId(
          w,
          { harness: "pi", flags: ["--runtime-session", session, "--env", pi], prompt: ask("p7") },
          {
            cwd: old,
            timeoutMs: 90_000,
          },
        )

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
      const unknown = await w.vibest(["project", "move", path.join(w.root, "p7", "nowhere")], { cwd: moved })
      expect(
        unknown.code !== 0 && unknown.stderr.includes("no project is recorded at"),
        `project move of an unknown directory: ${unknown.code} ${unknown.stderr}${unknown.stdout}`,
      )
      const done = await w.vibest(["project", "move", old], { cwd: moved })
      expect(done.code === 0, `project move: ${done.code} ${done.stderr}`)
      expect(!done.stderr.includes("a worktree of yours"), `vibest's own worktree was left to the user: ${done.stderr}`)
      const again = await w.vibest(["project", "move", old], { cwd: moved })
      expect(
        again.code !== 0 && again.stderr.includes("no project is recorded at"),
        `a second project move: ${again.code} ${again.stderr}${again.stdout}`,
      )
      const after = row<{ id: string }>(w, "SELECT project_id AS id FROM project_repository WHERE path = ?", moved)
      expect(after?.id === project!.id, `the project at ${moved} is ${after?.id}, was ${project!.id}`)
      expect(
        row<{ d: string }>(w, "SELECT directory AS d FROM project WHERE id = ?", project!.id)?.d === moved,
        "project.directory is not the new place",
      )
      const now = await w.api<Info>("/api/project/current", moved)
      expect(now.directory === info.directory, `the project folder is now ${now.directory}, was ${info.directory}`)
      const listed = (await w.json<{ data: Array<{ directory: string }> }>(["ls", "--stopped"], { cwd: moved })).data
      expect(
        listed.some((s) => s.directory === moved),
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
      "vibest ls outside any repository lists every project's sessions (the global view), and from a git repository that is no project answers ProjectNotFound, without the CLI running git",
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

      const listed = (JSON.parse(await w.ok(["ls"], { cwd: outside, env })) as { data: Array<{ agent: string }> }).data

      expect(
        listed.some((row) => row.agent === "coordinator"),
        `ls outside a project: ${JSON.stringify(listed)}`,
      )
      expect((await fs.readFile(log, "utf8").catch(() => "")) === "", "ls ran git")
      const repo = path.join(w.root, "no-project")
      await fs.mkdir(repo)
      const init = await w.run(repo, ["git", "init", "-q", "-b", "main"])
      expect(init.code === 0, init.stderr)
      const none = await w.vibest(["ls"], { cwd: repo, env })
      expect(
        none.code !== 0 && none.stderr.includes("ProjectNotFound"),
        `ls in a repository that is no project: ${none.stderr}${none.stdout}`,
      )
    },
  },
  {
    id: "P14",
    title:
      "only opening registers a Project: issue, attention, session link and unlink, automation create and project.locate from a git repository that is no Project answer ProjectNotFound and record nothing; after vibest project add the same issue ls works",
    run: async (w) => {
      needs("git")
      await w.ok(["server", "start"])
      const repo = await newRepository(w, "p14-no-project")
      const cwd = { cwd: repo }
      const projects = () => row<{ n: number }>(w, "SELECT COUNT(*) AS n FROM project")?.n ?? 0
      const before = projects()

      const ref = (sessionId: string) => JSON.stringify({ environmentId: w.environmentId, sessionId })
      const a = ref("ses_0123456789abABCDEFGHIJKLMN")
      const b = ref("ses_0123456789abABCDEFGHIJKLMO")

      const calls: ReadonlyArray<ReadonlyArray<string>> = [
        ["issue", "create", "x"],
        ["issue", "update", "1", "--status", "done"],
        ["issue", "ls"],
        ["issue", "get", "1"],
        ["attention", "open", "x"],
        ["attention", "resolve", "att_x", "--", "hi"],
        ["attention", "resolve", "att_x"],
        ["attention", "ls"],
        ["session", "link", a, b],
        ["session", "unlink", a, b],
        ["automation", "create", "p14", "--every", "1 hour", "--code-file", "p14.js"],
      ]

      for (const argv of calls) {
        const ran = await w.vibest(argv, cwd)
        expect(
          ran.code !== 0 &&
            ran.stderr.includes("ProjectNotFound") &&
            ran.stderr.includes("Next: Add it (`vibest project add "),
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
      await w.ok(["project", "add"], cwd)
      expect(projects() === before + 1, `vibest project add recorded ${projects() - before} projects`)
      expect(
        (await w.json<{ data: Array<unknown> }>(["issue", "ls"], cwd)).data.length === 0,
        "issue ls after project add",
      )
    },
  },
  {
    id: "P9",
    title:
      "vibest project create through vibestd: relative --from against the CLI directory; a non-empty target is left untouched",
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
        ["project", "create", "combo", "--from", "../a", "--from", "../b"],
        { cwd },
      )

      expect((await fs.realpath(created.directory)) === (await fs.realpath(path.join(cwd, "combo"))), created.directory)
      expect(created.folders.map((folder) => folder.name).join(",") === "a,b", JSON.stringify(created.folders))

      const full = path.join(cwd, "full")
      await fs.mkdir(full)
      await fs.writeFile(path.join(full, "keep"), "keep\n")
      const refused = await w.vibest(["project", "create", "full", "--from", "../a"], { cwd })
      expect(refused.code !== 0 && refused.stderr.includes("not empty"), refused.stderr)
      expect((await fs.readFile(path.join(full, "keep"), "utf8")) === "keep\n", "the non-empty target was touched")
    },
  },
  {
    id: "P15",
    title:
      "every call names its project by id: issue ls in each of two projects lists only that project's issues, issue ls outside any repository lists both (the global view), a page at a time with --limit and --cursor, and issue create outside any repository is refused",
    run: async (w) => {
      needs("git")
      await w.ok(["server", "start"])
      const outside = await fs.mkdtemp(path.join(w.root, "p15-outside-"))
      const created: Array<string> = []

      for (const name of ["p15-a", "p15-b"]) {
        const repo = await newRepository(w, name)
        await w.ok(["project", "add"], { cwd: repo })
        const issue = await w.json<{ issueId: string }>(["issue", "create", name], { cwd: repo })
        const own = (await w.json<{ data: Array<{ issueId: string }> }>(["issue", "ls"], { cwd: repo })).data
        expect(own.map((i) => i.issueId).join() === issue.issueId, `issue ls in ${name}: ${JSON.stringify(own)}`)
        created.push(issue.issueId)
      }

      type Page = { data: Array<{ issueId: string }>; cursor: { next?: string } }

      const first = await w.json<Page>(["issue", "ls", "--limit", "1"], { cwd: outside })
      expect(first.data.length === 1 && first.cursor.next !== undefined, `the first page: ${JSON.stringify(first)}`)

      const second = await w.json<Page>(["issue", "ls", "--limit", "1", "--cursor", first.cursor.next!], {
        cwd: outside,
      })

      const seen = [...first.data, ...second.data].map((i) => i.issueId)
      expect(
        created.every((id) => seen.includes(id)) && new Set(seen).size === seen.length,
        `two pages outside any repository: ${JSON.stringify(seen)}, created ${created}`,
      )

      const refused = await w.vibest(["issue", "create", "nowhere"], { cwd: outside })
      expect(
        refused.code !== 0 && refused.stderr.includes("acts on a project"),
        `issue create outside any repository: ${refused.code} ${refused.stderr}${refused.stdout}`,
      )
    },
  },
  {
    id: "P12",
    title:
      "vibest project archive hides a project from project ls (--all shows it with archivedAt) and keeps its project folder; vibest in its directory brings it back; a live session refuses the archive, naming that session, until --force archives it; an agent session lists its own project",
    run: async (w) => {
      needs("pi", "herdr")

      type Listed = Array<{ projectId: string; directory: string; archivedAt: number | null }>

      const repo = await fs.realpath(await newRepository(w, "p12"))
      await w.ok(["server", "start"])
      await w.ok(["project", "add"], { cwd: repo })
      const info = await w.api<Info>("/api/project/current", repo)
      await fs.mkdir(info.memory, { recursive: true })
      await fs.writeFile(path.join(info.memory, "kept.md"), "kept across the archive\n")
      const [project] = (await w.json<{ data: Listed }>(["project", "ls"])).data.filter((p) => p.directory === repo)
      expect(project !== undefined, "project ls does not show the new project")

      const archived = await w.json<{ projectId: string; archivedSessionIds: Array<string> }>(["project", "archive"], {
        cwd: repo,
      })

      expect(archived.projectId === project!.projectId, JSON.stringify(archived))
      expect(
        !(await w.json<{ data: Listed }>(["project", "ls"])).data.some((p) => p.projectId === project!.projectId),
        "archived project listed",
      )

      const all = (await w.json<{ data: Listed }>(["project", "ls", "--all"])).data.find(
        (p) => p.projectId === project!.projectId,
      )

      expect(all !== undefined && all.archivedAt !== null, `project ls --all: ${JSON.stringify(all)}`)
      expect(
        (await fs.readFile(path.join(info.memory, "kept.md"), "utf8")) === "kept across the archive\n",
        "the project folder changed",
      )

      const session = `${w.herdrSession}-p12`

      try {
        await w.entry({ cwd: repo, session })

        const fromAgent = await w.viaEntry(["project", "ls"], { cwd: repo })
        expect(
          fromAgent.code === 0 && fromAgent.stdout.includes(project!.projectId),
          `project ls from an agent session: ${fromAgent.code} ${fromAgent.stdout}${fromAgent.stderr}`,
        )

        const back = (await w.json<{ data: Listed }>(["project", "ls"])).data.find(
          (p) => p.projectId === project!.projectId,
        )

        expect(back?.archivedAt === null, `vibest in the directory did not bring it back: ${JSON.stringify(back)}`)

        const live = await w.entryOf(repo)
        const refused = await vibestd(w, repo, "POST", `/api/project/${project!.projectId}/archive`, {})

        const body = refused.error as {
          readonly _tag?: string
          readonly message?: string
          readonly reason?: { readonly type?: string; readonly sessionIds?: ReadonlyArray<string> }
        }

        expect(
          refused.status === 409 &&
            body?._tag === "ProjectArchiveRefused" &&
            body.reason?.type === "live_sessions" &&
            JSON.stringify(body.reason.sessionIds) === JSON.stringify([live]) &&
            (body.message ?? "").includes("live sessions"),
          `archive with a live session: ${JSON.stringify(refused)}`,
        )

        const forced = await w.json<{ archivedSessionIds: Array<string> }>(["project", "archive", repo, "--force"], {
          cwd: repo,
          timeoutMs: 60_000,
        })

        expect(forced.archivedSessionIds.length === 1, JSON.stringify(forced))
        expect(
          !(await w.json<{ data: Listed }>(["project", "ls"])).data.some((p) => p.projectId === project!.projectId),
          "forced archive listed",
        )
      } finally {
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "P17",
    title:
      "a folder that is not a git repository is a project: its subfolder is the same project, / is refused, vibest run works in the folder and archive leaves it, and after git init and a commit the same project's next agent gets its own worktree and its start records the repository",
    run: async (w) => {
      needs("pi", "herdr", "git")
      await fs.mkdir(path.join(w.root, "p17", "notes"), { recursive: true })
      const folder = await fs.realpath(path.join(w.root, "p17"))
      const cwd = { cwd: folder }
      await w.ok(["server", "start"])
      const added = await w.json<Added>(["project", "add"], cwd)
      expect(added.repositories.length === 0, `repositories of a plain folder: ${JSON.stringify(added)}`)
      const below = await w.json<Added>(["project", "add"], { cwd: path.join(folder, "notes") })
      expect(below.projectId === added.projectId, `project add in a subfolder: ${JSON.stringify(below)}`)
      const refused = await w.vibest(["project", "add", "/"], cwd)
      expect(
        refused.code !== 0 && refused.stderr.includes("ProjectFolderRefused"),
        `project add /: ${refused.code} ${refused.stderr}${refused.stdout}`,
      )

      const model = heldModel()
      model.release()
      const session = `${w.herdrSession}-p17`

      try {
        await w.entry({ ...cwd, session })
        const pi = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-p17", model.url)}`

        const agent = async (name: string) => {
          const id = await runId(
            w,
            { harness: "pi", flags: ["--runtime-session", session, "--env", pi], prompt: ask(name) },
            { ...cwd, timeoutMs: 90_000 },
          )

          await until(`${name}'s answer`, async () => (await replyOf(w, id, folder)).includes(`done-${name}`), 90_000)

          return {
            id,
            directory: row<{ d: string }>(w, "SELECT directory AS d FROM session WHERE id = ?", id)?.d ?? "",
          }
        }

        const shared = await agent("p17folder")
        expect(
          (model.systemOf("p17folder") ?? "").includes("it is not a git repository."),
          "the system prompt does not say that the directory is no git repository",
        )
        expect(shared.directory === folder, `vibest run in a plain folder works in ${shared.directory}`)

        const archived = await w.json<{ worktree: string; reasons: Array<string> }>(["archive", shared.id], {
          ...cwd,
          timeoutMs: 60_000,
        })

        expect(archived.worktree === "kept", `archive in a plain folder: ${JSON.stringify(archived)}`)
        await fs.access(path.join(folder, "notes"))

        for (const argv of [
          ["git", "init", "-q", "-b", "main"],
          ["git", "commit", "-q", "--allow-empty", "-m", "init"],
        ]) {
          const ran = await w.run(folder, argv)
          expect(ran.code === 0, `${argv.join(" ")}: ${ran.stderr}`)
        }

        const own = await agent("p17worktree")
        expect(own.directory.startsWith(w.vibestHome), `vibest run after git init works in ${own.directory}`)

        const recorded = row<{ id: string }>(
          w,
          "SELECT project_id AS id FROM project_repository WHERE path = ?",
          folder,
        )

        expect(recorded?.id === added.projectId, `the repository is recorded for ${recorded?.id}`)
        const again = await w.json<Added>(["project", "add"], cwd)
        expect(
          again.projectId === added.projectId && again.repositories.length === 1,
          `project add after git init: ${JSON.stringify(again)}`,
        )
      } finally {
        model.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "P13",
    title:
      "P13 vibest works in a repository whose path has non-ASCII characters: project add records that path, and an issue created there is listed there",
    run: async (w) => {
      const repo = await newRepository(w, path.join("p13", "项目 café 🙂"))
      const added = await w.json<{ projectId: string; directory: string }>(["project", "add"], { cwd: repo })
      expect(
        added.directory === repo,
        `project add recorded ${JSON.stringify(added.directory)}, not ${JSON.stringify(repo)}`,
      )

      const listed = (
        await w.json<{ data: Array<{ projectId: string; directory: string }> }>(["project", "ls"])
      ).data.find((p) => p.projectId === added.projectId)

      expect(listed?.directory === repo, `project ls: ${JSON.stringify(listed)}`)

      const created = await w.json<{ issueId: string }>(["issue", "create", "non-ASCII path"], { cwd: repo })
      const issues = (await w.json<{ data: Array<{ issueId: string }> }>(["issue", "ls"], { cwd: repo })).data
      expect(
        issues.some((issue) => issue.issueId === created.issueId),
        `issue ls in the same repository: ${JSON.stringify(issues)}`,
      )
    },
  },
]

export default { source: import.meta.filename, checks }
