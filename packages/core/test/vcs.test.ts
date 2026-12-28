import { assert, describe, it } from "@effect/vitest"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { Vcs } from "@vibest/core/vcs"
import { Effect, Fiber, FileSystem, Layer, Path } from "effect"
import { TestClock } from "effect/testing"

const REPO = "/worktrees/feat"

const PATCH = [
  "diff --git a/old.ts b/old.ts",
  "deleted file mode 100644",
  "--- a/old.ts",
  "+++ /dev/null",
  "@@ -1,3 +0,0 @@",
  "-a",
  "-b",
  "-c",
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +1,3 @@",
  "-one",
  "+uno",
  "+dos",
  "",
].join("\n")

const NEW_FILE =
  "diff --git a/new.md b/new.md\nnew file mode 100644\n--- /dev/null\n+++ b/new.md\n@@ -0,0 +1,2 @@\n+hi\n+there\n"

const newFile = (name: string) => NEW_FILE.replaceAll("new.md", name)

const platform = Layer.merge(
  FileSystem.layerNoop({ makeTempDirectoryScoped: () => Effect.succeed("/tmp/vibest-vcs-1") }),
  Path.layer,
)

interface Facts {
  readonly branch?: string
  readonly createdFrom?: string
}

const repository = (facts: Facts = {}) => {
  const branch = facts.branch ?? "feat/x"

  const answers = new Map<string, FakeSpawner.Process>(
    Object.entries({
      "rev-parse --show-prefix": { stdout: "\n" },
      "symbolic-ref --quiet --short HEAD": { stdout: `${branch}\n` },
      "symbolic-ref --quiet refs/remotes/origin/HEAD": { stdout: "refs/remotes/origin/main\n" },
      "rev-parse --verify --quiet HEAD": { stdout: "f00d\n" },
      [`reflog show --format=%gs refs/heads/${branch}`]: {
        stdout: `commit: work\nbranch: Created from ${facts.createdFrom ?? "main"}\n`,
      },
      "rev-parse --symbolic-full-name --verify --end-of-options main": { stdout: "refs/heads/main\n" },
      "merge-base refs/remotes/origin/main HEAD": { stdout: "base1\n" },
      "merge-base release HEAD": { stdout: "base2\n" },
      "diff --no-ext-diff --no-renames --name-status -z base1": { stdout: "M\0src/a.ts\0D\0old.ts\0" },
      "diff --no-ext-diff --no-renames --numstat -z base1": { stdout: "2\t1\tsrc/a.ts\x000\t3\told.ts\0" },
      "diff --no-ext-diff --no-renames --unified=3 base1": { stdout: PATCH },
      "diff --no-ext-diff --no-renames --name-status -z base2 HEAD": { stdout: "D\0old.ts\0" },
      "diff --no-ext-diff --no-renames --numstat -z base2 HEAD": { stdout: "0\t3\told.ts\0" },
      "diff --no-ext-diff --no-renames --unified=0 base2 HEAD": { stdout: PATCH.split("diff --git a/src")[0]! },
      "diff --no-ext-diff --no-renames --numstat -z HEAD": { stdout: "2\t1\tsrc/a.ts\0" },
      "status --porcelain=v1 --untracked-files=all --no-renames -z": { stdout: " M src/a.ts\0?? new.md\0" },
      "status --porcelain=v1 --untracked-files=normal --no-renames -z": { stdout: " M src/a.ts\0?? docs/\0" },
      "diff --no-index --unified=3 -- /dev/null new.md": { stdout: NEW_FILE, exitCode: 1 },
      "diff --no-index --unified=0 -- /dev/null new.md": { stdout: NEW_FILE, exitCode: 1 },
    }),
  )

  const { layer } = FakeSpawner.make((call) => {
    const line = call.args.slice(3).join(" ")

    if (call.cwd === `${REPO}/sub` && line === "rev-parse --show-prefix") return { stdout: "sub/\n" }

    if (call.cwd !== REPO) return { exitCode: 128, stderr: "not a git repository" }

    return answers.get(line) ?? { exitCode: 1 }
  })

  return Vcs.layer.pipe(Layer.provide(Layer.merge(layer, platform)))
}

const run = <A, E>(facts: Facts, use: (vcs: Vcs.Interface) => Effect.Effect<A, E>) =>
  Effect.flatMap(Vcs.Service, use).pipe(Effect.provide(repository(facts)))

describe("Vcs", () => {
  it.effect(
    "info names the current and default branch; a folder outside git or below the worktree root is NotInRepository",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* run({}, (vcs) => vcs.info(REPO)), {
          provider: "git",
          branch: { current: "feat/x", default: "main" },
        })
        assert.strictEqual((yield* Effect.flip(run({}, (vcs) => vcs.info("/folder"))))._tag, "NotInRepository")
        assert.strictEqual(
          (yield* Effect.flip(run({}, (vcs) => vcs.diff(`${REPO}/sub`, "working", {}))))._tag,
          "NotInRepository",
        )
      }),
  )

  it.effect("base: the branch it was created from, the default branch when on it, else null", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* run({}, (vcs) => vcs.base(REPO)), {
        name: "main",
        ref: "refs/heads/main",
        source: "reflog",
      })
      assert.isNull(yield* run({ createdFrom: "HEAD" }, (vcs) => vcs.base(REPO)))
      assert.deepStrictEqual(yield* run({ branch: "main" }, (vcs) => vcs.base(REPO)), {
        name: "main",
        ref: "refs/remotes/origin/main",
        source: "default",
      })
    }),
  )

  it.effect("status lists uncommitted files with line counts, untracked files counted from their content", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* run({}, (vcs) => vcs.status(REPO)), [
        { file: "new.md", additions: 2, deletions: 0, status: "added" },
        { file: "src/a.ts", additions: 2, deletions: 1, status: "modified" },
      ])
    }),
  )

  it.effect("branch diffs the merge-base with the default branch to the working copy, untracked files included", () =>
    Effect.gen(function* () {
      const files = yield* run({}, (vcs) => vcs.diff(REPO, "branch", {}))

      assert.deepStrictEqual(
        files.map(({ file, additions, deletions, status }) => ({ file, additions, deletions, status })),
        [
          { file: "new.md", additions: 2, deletions: 0, status: "added" },
          { file: "old.ts", additions: 0, deletions: 3, status: "deleted" },
          { file: "src/a.ts", additions: 2, deletions: 1, status: "modified" },
        ],
      )
      assert.strictEqual(files[0]!.patch, NEW_FILE)
      assert.isTrue(files[1]!.patch.startsWith("diff --git a/old.ts b/old.ts"))
      assert.isFalse(files[1]!.patch.includes("src/a.ts"))
      assert.isTrue(files[2]!.patch.startsWith("diff --git a/src/a.ts b/src/a.ts"))
    }),
  )

  it.effect(
    "committed diffs a given base's merge-base to HEAD without untracked files; folders lists an untracked folder once",
    () =>
      Effect.gen(function* () {
        const committed = yield* run({}, (vcs) => vcs.diff(REPO, "committed", { base: "release", context: 0 }))
        assert.deepStrictEqual(
          committed.map((file) => [file.file, file.status]),
          [["old.ts", "deleted"]],
        )

        const folders = yield* run({}, (vcs) => vcs.diff(REPO, "branch", { untracked: "folders" }))
        assert.deepStrictEqual(folders[0], {
          file: "docs/",
          patch: "",
          additions: 0,
          deletions: 0,
          status: "added",
          more: true,
        })
      }),
  )

  it("a line of the file that begins with ++ or -- is counted, the names above it are not", () => {
    const names = "diff --git a/a.md b/a.md\n--- a/a.md\n+++ b/a.md\n"

    assert.deepStrictEqual(Vcs.countPatch(`${names}@@ -1,2 +1,3 @@\n--- old\n-old\n+++ new\n+-- new\n+new\n`), {
      additions: 3,
      deletions: 2,
    })
    assert.deepStrictEqual(Vcs.countPatch("diff --git a/a.bin b/a.bin\nBinary files differ\n"), {
      additions: 0,
      deletions: 0,
    })
  })

  it.effect("many new files are read in two processes, and one that they do not name on its own", () =>
    Effect.gen(function* () {
      const files = ["a.md", "b.md", "c d.md", "nested/", 'say "hi".md']
      const together = files.slice(0, 3)

      const { layer, calls } = FakeSpawner.make((call) => {
        if (call.line.includes("status")) return { stdout: files.map((file) => `?? ${file}\0`).join("") }

        if (call.line.includes("--no-index")) return { stdout: NEW_FILE, exitCode: 1 }

        if (call.env?.GIT_INDEX_FILE !== "/tmp/vibest-vcs-1/index") return { stdout: "\n" }

        if (call.line.includes("--numstat")) return { stdout: together.map((file) => `2\t0\t${file}\0`).join("") }

        return { stdout: call.line.includes("--unified=3") ? together.map(newFile).join("") : "" }
      })

      const vcs = yield* Effect.provide(Vcs.Service, Vcs.layer.pipe(Layer.provide(Layer.merge(layer, platform))))

      const listed = yield* vcs.status(REPO)
      assert.deepStrictEqual(
        listed.map(({ file, additions }) => [file, additions]),
        [
          ["a.md", 2],
          ["b.md", 2],
          ["c d.md", 2],
          ["nested/", 0],
          ['say "hi".md', 2],
        ],
      )
      assert.deepStrictEqual(
        calls.flatMap((call) => (/ add | diff /.test(call.line) ? [call.args.at(-1)] : [])),
        ["--pathspec-file-nul", "-z", 'say "hi".md'],
      )

      assert.isTrue(calls.some((call) => call.line.includes("core.hooksPath=/dev/null") && call.line.includes(" add ")))

      const changed = yield* vcs.diff(REPO, "working", {})
      assert.deepStrictEqual(
        changed.map(({ patch }) => patch),
        [...together.map(newFile), "", NEW_FILE],
      )
    }),
  )

  it.effect("at most four git processes run at once, however many ask", () =>
    Effect.gen(function* () {
      const running = { now: 0, most: 0 }

      const { layer } = FakeSpawner.make(() =>
        Effect.gen(function* () {
          running.now++
          running.most = Math.max(running.most, running.now)
          yield* Effect.sleep("10 millis")
          running.now--

          return { stdout: "\n" }
        }),
      )

      const asked = yield* Vcs.Service.pipe(
        Effect.flatMap((vcs) =>
          Effect.forEach(Array.from({ length: 10 }), () => vcs.info(REPO), { concurrency: "unbounded" }),
        ),
        Effect.provide(Vcs.layer.pipe(Layer.provide(Layer.merge(layer, platform)))),
        Effect.forkChild,
      )

      yield* TestClock.adjust("1 second")
      assert.lengthOf(yield* Fiber.join(asked), 10)
      assert.strictEqual(running.most, 4)
    }),
  )
})
