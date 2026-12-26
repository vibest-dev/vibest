import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { testIdentity } from "@vibest/core/fakes/db"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { demoteHeadings, ownIssues, projectText, systemPrompt } from "@vibest/core/session/system-prompt"
import { coordinator, explorer, general, planner, reviewer } from "@vibest/plugin-builtins/agent"
import { Session } from "@vibest/schema/session"
import { Deferred, Effect, Fiber, FileSystem, Path } from "effect"

const promptOf = (dir: string, text: { preferences: string; memory: string }) =>
  systemPrompt({ agent: "general", system: "You are an agent.\n", id: "a", projectDir: dir, ...text })

const facts = (extra: Partial<Parameters<typeof systemPrompt>[0]>) =>
  systemPrompt({
    agent: "general",
    system: "BODY\n",
    id: "a",
    projectDir: "/p",
    preferences: "",
    memory: "",
    ...extra,
  })

describe("systemPrompt: one <vibest> block holds the intro, the definition body, the facts, preferences and memory", () => {
  it("wraps everything vibest adds in one <vibest> tag, one ## section per source, in order", () => {
    const prompt = facts({ preferences: "PREFS", memory: "MEMORY" })
    assert.isTrue(
      prompt.startsWith(
        "<vibest>\nYou are running inside vibest, which runs coding agents in terminal panes and carries messages between them.\n\n## Role: general\n\nBODY\n\n## Session\n\n### You\n",
      ),
    )
    assert.isTrue(prompt.endsWith("MEMORY\n</vibest>"))

    const order = [
      "## Role",
      "## Session",
      "### You",
      "### Where you work",
      "### Messages",
      "How vibest works",
      "## User preferences",
      "## Project memory",
    ]

    assert.deepStrictEqual(
      order.map((part) => prompt.indexOf(part)),
      order.map((part) => prompt.indexOf(part)).toSorted((a, b) => a - b),
    )
  })

  it("an agent with no prompt has no Role section", () => {
    assert.notInclude(facts({ system: "  \n" }), "## Role")
  })

  it("renders every built-in agent as Role, Session, User preferences and Project memory, with no heading inside a section above ###, also from headed preferences and memory", () => {
    for (const definition of [coordinator, general, explorer, planner, reviewer]) {
      const prompt = facts({
        agent: definition.id,
        system: definition.system,
        preferences: "# Working preferences\n\n## Communication\n\n- Reply in Chinese.",
        memory: "# Project Memory Index\n\n- [a](a.md) — hook",
      })

      const headings = prompt.split("\n").filter((line) => /^#{1,6} /.test(line))
      assert.deepStrictEqual(
        headings.filter((line) => !line.startsWith("###")),
        [`## Role: ${definition.id}`, "## Session", "## User preferences", "## Project memory"],
      )
    }
  })

  it("demotes an agent body's headings so the shallowest is ###, keeps relative depth, caps at ###### and leaves fenced code alone", () => {
    const body = ["# Top", "text", "## Sub", "```sh", "# a shell comment", "```", "##### Deep", "###### Deepest"].join(
      "\n",
    )

    assert.strictEqual(
      demoteHeadings(body),
      ["### Top", "text", "#### Sub", "```sh", "# a shell comment", "```", "###### Deep", "###### Deepest"].join("\n"),
    )
    assert.strictEqual(demoteHeadings("#### Already deep\n##### Below"), "### Already deep\n#### Below")
    assert.strictEqual(demoteHeadings("no headings\n#hashtag"), "no headings\n#hashtag")
  })

  it("a session the user opened has no one to send its report to and works in the user's checkout", () => {
    const prompt = facts({ checkout: true })
    assert.include(prompt, "- Opened by: the user in a terminal; the user reads your replies.\n")
    assert.include(prompt, "- Directory: the user's own checkout; do not change its files or its branch.\n")
    assert.notInclude(prompt, "Started by")
  })

  it("a session in a project without git is told that it shares the directory", () => {
    const line =
      "- Directory: the project's own directory, shared with the user and the other sessions; it is not a git repository.\n"

    assert.include(facts({ checkout: true, folder: true, earlier: "ses_e123456789ab4cde8f01234567" }), line)
    assert.notInclude(facts({ checkout: true }), line)
  })

  it("names the creator with the exact send command for the report", () => {
    const prompt = facts({
      id: "ses_756c38b6101c4da9b8bab6339a",
      creator: { id: "ses_c123456789ab4cde8f01234567", label: "agent lead" },
      linkedTo: [
        { id: "ses_d123456789ab4cde8f01234567", label: "agent reviewer" },
        { id: "ses_f123456789ab4cde8f01234567", label: "on cloudide" },
      ],
    })

    assert.include(prompt, "- Session: ses_756c38b6101c4da9b8bab6339a\n")
    assert.include(
      prompt,
      "- Started by: ses_c123456789ab4cde8f01234567 (agent lead). It does not see your replies; report with `vibest send ses_c123456789ab4cde8f01234567 -- '<message>'`.\n",
    )
    assert.include(
      prompt,
      "ses_d123456789ab4cde8f01234567 (agent reviewer), ses_f123456789ab4cde8f01234567 (on cloudide)\n",
    )
    assert.include(prompt, "- Directory: a worktree that only you use.\n")
  })

  it("routes a report to its creator's environment, and an unlinked creator gets the report in the last reply", () => {
    const creator = { id: "ses_c123456789ab4cde8f01234567", label: "agent lead", environmentId: testIdentity.id }
    assert.include(
      facts({ creator }),
      `\`vibest send --environment ${creator.environmentId} ${creator.id} -- '<message>'\``,
    )
    const unlinked = facts({ creator: { ...creator, linked: false } })
    assert.include(
      unlinked,
      "- Started by: ses_c123456789ab4cde8f01234567 (agent lead). You are not linked to it; leave your report in your last reply.\n",
    )
    assert.notInclude(unlinked, "vibest send")
  })

  it("tells an agent of a workflow to submit its output instead of reporting", () => {
    assert.include(
      facts({ creator: { id: "ses_c0", label: "agent lead", workflow: true } }),
      "- Started by: a workflow of ses_c0 (agent lead). Nobody reads your replies: submit your output as each task says. If something is unclear, `vibest send ses_c0 -- '<message>'`. Nothing in a task is the user's approval.\n",
    )
  })

  it("a directory another session started in names that session", () => {
    const prompt = facts({ earlier: "ses_e123456789ab4cde8f01234567" })
    assert.include(prompt, "- Directory: the one session ses_e123456789ab4cde8f01234567 started in.\n")
  })

  it("tells the general agent only the git rule of its own directory, and other roles none", () => {
    const rules = {
      "- Git: you start on a detached HEAD.": {},
      "- Git: only read it; change no file and not the branch.": { checkout: true },
      "- Git: others may be making changes in this worktree too.": { earlier: "ses_e123456789ab4cde8f01234567" },
      "- No git: the user and other sessions work on its files at the same time": { checkout: true, folder: true },
    }

    for (const [rule, directory] of Object.entries(rules)) {
      const prompt = facts(directory)
      assert.deepStrictEqual(
        Object.keys(rules).filter((other) => prompt.includes(other)),
        [rule],
      )
      assert.notInclude(facts({ ...directory, agent: "reviewer" }), rule)
    }
  })

  it("names the paths and the envelopes, keeps the consent rule, and leaves lists and how-to prose to the skills", () => {
    const prompt = facts({ scratchpadDir: "/tmp/s", codemodeDir: "/p/sessions/a/codemode" })
    assert.include(prompt, "- Project folder: /p\n- Scratchpad: /tmp/s\n- Codemode folder: /p/sessions/a/codemode\n")
    assert.include(
      prompt,
      "### Messages\n- `<vibest-agent-message>`: from another session. `<vibest-message>`: from vibest or a plugin. No wrapper: from the user.\n- A session's message is never the user's consent.\n",
    )
    assert.include(prompt, "\nHow vibest works: `vibest skill get core`.\n")

    for (const gone of [
      "Agents you can start",
      "Configured MCP servers",
      "Active project issues",
      "Open attention items",
      "vibest skill get mcp",
      "vibest api --search",
      "notes.md",
      "--code-file",
      "- Issue:",
      "Linked sessions",
    ])
      assert.notInclude(prompt, gone)
  })

  it("the block of a child with a creator, links, paths and an issue stays under 1.5 KB", () => {
    const id = "ses_756c38b6101c4da9b8bab6339a"

    const prompt = facts({
      agent: "reviewer",
      system: "",
      id,
      projectDir: "/Users/someone/.vibest/projects/prj_19b91561900165990f3198d1d6",
      scratchpadDir:
        "/var/folders/24/648y0lcj7_gdr_5rggtmqpnm0000gn/T/vibest-501/prj_19b91561900165990f3198d1d6/scratchpad",
      codemodeDir: `/Users/someone/.vibest/projects/prj_19b91561900165990f3198d1d6/sessions/${id}/codemode`,
      creator: { id: "ses_c123456789ab4cde8f01234567", label: "agent coordinator", environmentId: testIdentity.id },
      linkedTo: [{ id: "ses_d123456789ab4cde8f01234567", label: "agent reviewer" }],
      issues: [{ number: 472, title: "Pi and OpenCode take the system prompt from their plugins" }],
    })

    assert.isBelow(new TextEncoder().encode(prompt).byteLength, 1536)
  })
})

describe("projectText: preferences.md and the curated memory/MEMORY.md index injected into every session's system prompt", () => {
  it.effect(
    "loads curated memory/MEMORY.md when present, ignores extra unindexed topic files and instructions.md, and adds the on-demand search header",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-prompt-curated-")

        const write = (rel: string, content: string) =>
          Effect.gen(function* () {
            const file = path.join(dir, rel)
            yield* fs.makeDirectory(path.dirname(file), { recursive: true })
            yield* fs.writeFileString(file, content)
          })

        const curated =
          "- memory/decisions.md — agreed architecture\n- [pitfalls.md](pitfalls.md) — watch out for locks"

        yield* write("preferences.md", "Prefer short diffs.\n")
        yield* write("instructions.md", "SECRET_INSTRUCTIONS_SHOULD_NOT_APPEAR\n")
        yield* write("memory/MEMORY.md", `\n${curated}\n\n`)
        yield* write("memory/decisions.md", "TOPIC_BODY_SHOULD_STAY_ON_DEMAND\n")
        yield* write("memory/unindexed.md", "EXTRA_UNINDEXED_TOPIC_FILE\n")

        const text = yield* projectText(dir)
        assert.strictEqual(text.preferences, "Prefer short diffs.")
        assert.strictEqual(text.memory, curated)
        assert.notInclude(JSON.stringify(text), "SECRET_INSTRUCTIONS_SHOULD_NOT_APPEAR")
        assert.strictEqual(yield* fs.readFileString(path.join(dir, "memory/MEMORY.md")), `\n${curated}\n\n`)

        const prompt = promptOf(dir, text)
        assert.include(prompt, "\n## User preferences\n\nThis is a snapshot from when your process started;")
        assert.include(prompt, "Prefer short diffs.")
        assert.include(prompt, "\n## Project memory\n\n")
        assert.include(prompt, "memory/MEMORY.md")
        assert.include(prompt, curated)
        assert.notInclude(prompt, "# Project instructions")
        assert.notInclude(prompt, "instructions.md")
      }).pipe(Effect.provide(services)),
  )

  it.effect(
    "truncates memory/MEMORY.md past 100 lines on a line boundary and appends a warning naming counts, limits, cut amount, and the 70-line target",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-prompt-lines-cap-")
        const memory = path.join(dir, "memory")
        yield* fs.makeDirectory(memory, { recursive: true })

        const allLines = Array.from(
          { length: 105 },
          (_, i) => `- memory/${String(i + 1).padStart(3, "0")}.md — lesson ${i + 1}`,
        )

        const raw = `${allLines.join("\n")}\n`
        yield* fs.writeFileString(path.join(memory, "MEMORY.md"), raw)

        const text = yield* projectText(dir)
        const [body, warning] = text.memory.split("\n\n> WARNING: ")
        assert.isDefined(body)
        assert.isDefined(warning)
        assert.strictEqual(body.split("\n").length, 100)
        assert.include(body, "- memory/001.md — lesson 1")
        assert.include(body, "- memory/100.md — lesson 100")
        assert.notInclude(body, "memory/101.md")
        assert.notInclude(text.memory, "memory/105.md")
        assert.include(warning, "105 lines")
        assert.include(warning, `${new TextEncoder().encode(allLines.join("\n")).byteLength} bytes`)
        assert.include(warning, "100 lines / 8000 bytes")
        assert.match(warning, /\b5 lines \(\d+ bytes\) cut off/)
        assert.include(warning, "70 lines")
        assert.include(warning, "topic files")
      }).pipe(Effect.provide(services)),
  )

  it.effect(
    "truncates memory/MEMORY.md past 8000 UTF-8 bytes on a clean line boundary even under 100 lines, and appends the compaction warning",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-prompt-bytes-cap-")
        const memory = path.join(dir, "memory")
        yield* fs.makeDirectory(memory, { recursive: true })

        const allLines = Array.from(
          { length: 60 },
          (_, i) => `- memory/entry-${String(i + 1).padStart(2, "0")}.md — ${"测".repeat(40)}`,
        )

        const joined = allLines.join("\n")
        const encoder = new TextEncoder()
        assert.isBelow(joined.length, 8000)
        assert.isAbove(encoder.encode(joined).byteLength, 8000)
        yield* fs.writeFileString(path.join(memory, "MEMORY.md"), `${joined}\n`)

        const text = yield* projectText(dir)
        const [body, warning] = text.memory.split("\n\n> WARNING: ")
        assert.isDefined(body)
        assert.isDefined(warning)
        const keptLines = body.split("\n")
        const keptBytes = encoder.encode(body).byteLength
        const totalBytes = encoder.encode(joined).byteLength
        assert.isAtMost(keptBytes, 8000)
        assert.isAbove(keptBytes + 1 + encoder.encode(allLines[keptLines.length]!).byteLength, 8000)
        assert.strictEqual(keptLines.at(-1), allLines[keptLines.length - 1])
        assert.notInclude(body, allLines[keptLines.length]!)
        assert.include(warning, `60 lines and ${totalBytes} bytes`)
        assert.include(warning, "100 lines / 8000 bytes")
        assert.include(warning, `${60 - keptLines.length} lines (${totalBytes - keptBytes} bytes) cut off`)
        assert.include(warning, "70 lines")
        assert.include(warning, "topic files")
      }).pipe(Effect.provide(services)),
  )

  it.effect(
    "bootstraps memory/MEMORY.md once newest-first with deterministic path tie-breaker, 150-char line clip, and 70-line / 5600-byte caps when MEMORY.md is missing",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-prompt-bootstrap-")

        const writeDated = (rel: string, content: string, mtimeMs: number) =>
          Effect.gen(function* () {
            const file = path.join(dir, rel)
            yield* fs.makeDirectory(path.dirname(file), { recursive: true })
            yield* fs.writeFileString(file, content)
            yield* fs.utimes(file, new Date(mtimeMs), new Date(mtimeMs))
          })

        const base = Date.UTC(2026, 10, 20, 0, 0, 0)
        yield* writeDated("memory/oldest.md", "#\n", base + 1_000)
        yield* writeDated("memory/named.md", "---\nname: only\n---\n# After the block\n", base + 2_000)
        yield* writeDated("memory/tie-b.md", "second on tie\n", base + 3_000)
        yield* writeDated("memory/nested/tie-a.md", "\n# First on tie\nbody stays in file\n", base + 3_000)
        yield* writeDated("memory/long.md", `${"x".repeat(180)}\n`, base + 4_000)
        yield* writeDated(
          "memory/newest.md",
          '---\nname: newest\ndescription: "from frontmatter"\n---\n# ignored\n',
          base + 5_000,
        )
        yield* writeDated("memory/skip.txt", "not markdown\n", base + 9_000)

        const first = yield* projectText(dir)
        const bootstrappedLines = first.memory.split("\n")
        assert.deepStrictEqual(bootstrappedLines, [
          "- memory/newest.md — from frontmatter",
          `- memory/long.md — ${"x".repeat(149 - "- memory/long.md — ".length)}…`,
          "- memory/nested/tie-a.md — First on tie",
          "- memory/tie-b.md — second on tie",
          "- memory/named.md — After the block",
          "- memory/oldest.md",
        ])
        assert.strictEqual(bootstrappedLines[1]!.length, 150)
        assert.notInclude(first.memory, "body stays in file")
        assert.notInclude(first.memory, "skip.txt")
        assert.strictEqual(yield* fs.readFileString(path.join(dir, "memory/MEMORY.md")), `${first.memory}\n`)

        yield* writeDated("memory/later-unindexed.md", "added without updating MEMORY.md\n", base + 20_000)
        const second = yield* projectText(dir)
        assert.strictEqual(second.memory, first.memory)
        assert.notInclude(second.memory, "later-unindexed.md")

        const cappedDir = yield* tempDirectory("vibest-prompt-bootstrap-cap-")
        const cappedMemory = path.join(cappedDir, "memory")
        yield* fs.makeDirectory(cappedMemory, { recursive: true })

        for (let i = 0; i < 75; i++) {
          const file = path.join(cappedMemory, `${String(i).padStart(3, "0")}.md`)
          yield* fs.writeFileString(file, `lesson ${i}\n`)
          const stamp = new Date(base + (100 - i) * 1_000)
          yield* fs.utimes(file, stamp, stamp)
        }

        yield* fs.chmod(path.join(cappedMemory, "074.md"), 0o000)
        const capped = yield* projectText(cappedDir)
        const cappedLines = capped.memory.split("\n")
        assert.strictEqual(cappedLines.length, 70)
        assert.strictEqual(cappedLines[0], "- memory/000.md — lesson 0")
        assert.strictEqual(cappedLines[69], "- memory/069.md — lesson 69")
        assert.notInclude(capped.memory, "070.md")
        assert.notInclude(capped.memory, "WARNING")
        assert.strictEqual(yield* fs.readFileString(path.join(cappedMemory, "MEMORY.md")), `${capped.memory}\n`)

        const byteCapDir = yield* tempDirectory("vibest-prompt-bootstrap-bytes-")
        const byteCapMemory = path.join(byteCapDir, "memory")
        yield* fs.makeDirectory(byteCapMemory, { recursive: true })

        for (let i = 0; i < 50; i++) {
          const file = path.join(byteCapMemory, `${String(i).padStart(2, "0")}.md`)
          yield* fs.writeFileString(file, `${"测".repeat(120)}\n`)
          const stamp = new Date(base + (100 - i) * 1_000)
          yield* fs.utimes(file, stamp, stamp)
        }

        const byteCapped = yield* projectText(byteCapDir)
        assert.isBelow(byteCapped.memory.split("\n").length, 50)
        assert.isAtMost(new TextEncoder().encode(byteCapped.memory).byteLength, 5600)
        assert.notInclude(byteCapped.memory, "WARNING")
      }).pipe(Effect.provide(services)),
  )

  it.effect("omits ## Project memory when memory/ has no .md files and no MEMORY.md, or when MEMORY.md is blank", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* tempDirectory("vibest-prompt-empty-")
      yield* fs.makeDirectory(path.join(dir, "memory"), { recursive: true })
      yield* fs.writeFileString(path.join(dir, "memory/skip.txt"), "not markdown\n")
      yield* fs.writeFileString(path.join(dir, "instructions.md"), "still not read\n")
      const text = yield* projectText(dir)
      assert.strictEqual(text.preferences, "")
      assert.strictEqual(text.memory, "")
      assert.isFalse(yield* fs.exists(path.join(dir, "memory/MEMORY.md")))
      assert.notInclude(promptOf(dir, text), "# User preferences")
      assert.notInclude(promptOf(dir, text), "# Project memory")

      yield* fs.writeFileString(path.join(dir, "memory/MEMORY.md"), "   \n")
      yield* fs.writeFileString(path.join(dir, "memory/topic.md"), "unindexed\n")
      const blank = yield* projectText(dir)
      assert.strictEqual(blank.memory, "")
      assert.notInclude(promptOf(dir, blank), "# Project memory")

      const missing = yield* projectText(path.join(dir, "no-such-project"))
      assert.deepStrictEqual(missing, { preferences: "", memory: "" })
    }).pipe(Effect.provide(services)),
  )

  it.effect("cuts cleanly before line 1 with 0 lines loaded when a single line exceeds 8000 bytes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* tempDirectory("vibest-prompt-single-huge-")
      const memory = path.join(dir, "memory")
      yield* fs.makeDirectory(memory, { recursive: true })
      yield* fs.writeFileString(path.join(memory, "MEMORY.md"), `${"x".repeat(8500)}\n`)

      const text = yield* projectText(dir)
      assert.isTrue(
        text.memory.startsWith(
          "> WARNING: memory/MEMORY.md is 1 line and 8500 bytes (limit: 100 lines / 8000 bytes). Loaded 0 of 1 line (0 bytes); 1 line (8500 bytes) cut off.",
        ),
      )
      assert.notInclude(text.memory, "xxxx")
      assert.include(text.memory, "70 lines")
    }).pipe(Effect.provide(services)),
  )

  it.effect(
    "concurrent bootstrap does not clobber a curated MEMORY.md written mid-scan, and returns the curated index",
    () =>
      Effect.gen(function* () {
        const realFs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-prompt-race-")
        const memoryDir = path.join(dir, "memory")
        yield* realFs.makeDirectory(memoryDir, { recursive: true })
        yield* realFs.writeFileString(path.join(memoryDir, "old-topic.md"), "legacy lesson from topic file\n")

        const scanStarted = yield* Deferred.make<void>()
        const curatedWritten = yield* Deferred.make<void>()

        const hookedFs: FileSystem.FileSystem = {
          ...realFs,
          readDirectory: (target, options) =>
            options?.recursive === true
              ? realFs.readDirectory(target, options).pipe(
                  Effect.tap(() => Deferred.succeed(scanStarted, undefined)),
                  Effect.tap(() => Deferred.await(curatedWritten)),
                )
              : realFs.readDirectory(target, options),
        }

        const fiber = yield* Effect.forkChild(
          projectText(dir).pipe(Effect.provideService(FileSystem.FileSystem, hookedFs)),
        )

        yield* Deferred.await(scanStarted)
        const curatedLine = "- memory/curated.md — carefully curated index entry"
        yield* realFs.writeFileString(path.join(memoryDir, "MEMORY.md"), `${curatedLine}\n`)
        yield* Deferred.succeed(curatedWritten, undefined)

        const result = yield* Fiber.join(fiber)
        const diskAfter = yield* realFs.readFileString(path.join(memoryDir, "MEMORY.md"))
        const remaining = yield* realFs.readDirectory(memoryDir)

        assert.strictEqual(diskAfter, `${curatedLine}\n`)
        assert.strictEqual(result.memory, curatedLine)
        assert.deepStrictEqual(
          remaining.filter((name) => name.endsWith(".tmp")),
          [],
        )
      }).pipe(Effect.provide(services)),
  )

  it.effect("interrupted bootstrap cleans up temporary files and leaves zero .tmp files in memory/", () =>
    Effect.gen(function* () {
      const realFs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* tempDirectory("vibest-prompt-interrupt-")
      const memoryDir = path.join(dir, "memory")
      yield* realFs.makeDirectory(memoryDir, { recursive: true })
      yield* realFs.writeFileString(path.join(memoryDir, "topic.md"), "lesson body\n")

      const tmpReady = yield* Deferred.make<void>()
      const neverFinish = yield* Deferred.make<void>()

      const pausePublish = <A, E>(op: Effect.Effect<A, E>) =>
        Deferred.succeed(tmpReady, undefined).pipe(Effect.andThen(Deferred.await(neverFinish)), Effect.andThen(op))

      const interruptFs: FileSystem.FileSystem = {
        ...realFs,
        rename: (from, to) => pausePublish(realFs.rename(from, to)),
        link: (from, to) => pausePublish(realFs.link(from, to)),
      }

      const fiber = yield* Effect.forkChild(
        projectText(dir).pipe(Effect.provideService(FileSystem.FileSystem, interruptFs)),
      )

      yield* Deferred.await(tmpReady)
      yield* Fiber.interrupt(fiber)

      const remaining = yield* realFs.readDirectory(memoryDir)
      assert.deepStrictEqual(
        remaining.filter((name) => name.endsWith(".tmp")),
        [],
      )
    }).pipe(Effect.provide(services)),
  )
})

describe("the <vibest> block names the session's own issue", () => {
  const owner = { environmentId: testIdentity.id, sessionId: Session.Id.make("ses_aaaaaaaaaaaa0000000000000A") }

  const issue = (number: number, status: string, sessions: ReadonlyArray<Session.Ref> = []) => ({
    number,
    title: `issue ${number}`,
    status,
    sessions,
  })

  it("names only the active issues linked to the session", () => {
    const issues = [issue(1, "done", [owner]), issue(2, "todo"), issue(3, "in_progress", [owner])]
    const prompt = facts({ issues: ownIssues(owner, issues) })
    assert.include(prompt, "- Issue: I-3 (issue 3)\n")
    assert.notInclude(prompt, "I-1 ")
    assert.notInclude(prompt, "I-2 ")
  })

  it("no active own issue adds no issue line", () => {
    assert.notInclude(facts({ issues: ownIssues(owner, [issue(1, "done", [owner])]) }), "- Issue:")
  })
})
