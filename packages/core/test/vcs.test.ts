import { assert, describe, it } from "@effect/vitest"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { Vcs } from "@vibest/core/vcs"
import { Effect, Layer } from "effect"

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

  return Vcs.layer.pipe(Layer.provide(layer))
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
})
