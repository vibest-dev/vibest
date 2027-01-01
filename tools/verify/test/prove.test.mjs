import { describe, expect, test } from "bun:test"

import {
  classify,
  formatReport,
  goOutcome,
  isNonCode,
  parseCargoJson,
  playOutcome,
  rustOutcome,
  scanChanges,
  verdict,
  vitestOutcome,
  waiver,
  withInlineTests,
} from "../src/prove.mjs"

describe("prove classification, Rust targets, and inline splicing", () => {
  test("classifies the five supported test kinds once and ignores unsupported files", () => {
    const exists = (filePath) =>
      filePath.endsWith("tests/window.rs") ||
      filePath.endsWith("tests/logic/main.rs") ||
      filePath.endsWith("src/padding.rs")

    expect(classify("packages/core/test/git.test.ts", exists)?.runner).toBe("vitest")
    expect(classify("packages/ui/test/design.test.tsx", exists)?.runner).toBe("vitest")
    expect(classify("packages/runtime-rex/test/unit/protocol.test.ts", exists)?.runner).toBe("vitest")
    expect(classify("apps/vibest-mobile/test/connect.test.tsx", exists)?.runner).toBe("vitest")
    expect(classify("apps/vibest-herdr-app-layout/src/shared/github.test.ts", exists)?.runner).toBe("vitest")
    expect(classify("tools/oxlint/source/no-comments.test.mjs", exists)?.runner).toBe("vitest")
    expect(classify("go/update/replace_test.go", exists)?.runner).toBe("go")
    expect(classify("packages/desktop/features/changes/scripts/seen-after-staging.json", exists)?.runner).toBe("play")

    expect(classify("packages/desktop/crates/state/src/folder_chooser/tests.rs", exists)).toMatchObject({
      runner: "rust",
      targetSrc: "packages/desktop/crates/state/src/lib.rs",
      item: { prefix: "folder_chooser::tests::" },
    })

    expect(classify("packages/desktop/crates/terminal/src/padding_tests.rs", exists)).toMatchObject({
      runner: "rust",
      targetSrc: "packages/desktop/crates/terminal/src/lib.rs",
      item: { prefix: "padding::tests::" },
    })

    expect(classify("packages/desktop/apps/desktop/src/workflow_tests.rs", exists)).toMatchObject({
      runner: "rust",
      targetSrc: "packages/desktop/apps/desktop/src/lib.rs",
      item: { prefix: "workflow_tests::" },
    })

    expect(classify("packages/desktop/crates/client/tests/window/sidebar.rs", exists)).toMatchObject({
      runner: "rust",
      targetSrc: "packages/desktop/crates/client/tests/window.rs",
      item: { prefix: "" },
    })

    expect(classify("packages/desktop/crates/state/tests/logic/automations.rs", exists)).toMatchObject({
      runner: "rust",
      targetSrc: "packages/desktop/crates/state/tests/logic/main.rs",
      item: { prefix: "" },
    })

    expect(classify("packages/desktop/crates/client/tests/playing/mod.rs", exists)).toBe("support")
    expect(classify("e2e/test/workflows.test.ts", exists)).toBeNull()
    expect(classify("packages/desktop/scripts/test-page.mjs", exists)).toBeNull()
    expect(classify("skills/skills_test.go", exists)).toBeNull()
    expect(classify("packages/core/src/harness.ts", exists)).toBeNull()

    expect(isNonCode("docs/features/desktop.md")).toBe(true)
    expect(isNonCode(".agents/rules/way-of-working.md")).toBe(true)
    expect(isNonCode("skills/a2ui/SKILL.md")).toBe(false)
  })

  test("preserves inline Rust test modules with attributes and rejects mid-file modules", () => {
    const base = "pub fn broken() -> i32 {\n    1\n}\n"

    const head = [
      "pub fn broken() -> i32 {",
      "    2",
      "}",
      "",
      "#[cfg(test)]",
      '#[allow(clippy::unwrap_used, reason = "fixture")]',
      "mod tests {",
      "    #[test]",
      "    fn returns_two() { assert_eq!(super::broken(), 2); }",
      "}",
      "",
    ].join("\n")

    const merged = withInlineTests(base, head)

    expect(merged).toContain("    1\n")
    expect(merged).toContain("fn returns_two()")
    expect(merged).not.toContain("    2\n}")
    expect(withInlineTests("", "#[cfg(test)]\nmod tests {\n}\npub fn trailing() {}\n")).toBeNull()
  })

  test("plans per-file Go test names, Rust crate+target+prefix, cliBuild via Vitest, and cut-off Rust unit files", () => {
    const existingBase = new Set([
      "packages/desktop/crates/state/src/evidence.rs",
      "packages/desktop/crates/state/tests/logic/main.rs",
      "packages/desktop/features/files/src/preview.rs",
    ])

    const existingHead = new Set([
      ...existingBase,
      "packages/desktop/features/files/src/preview/tests.rs",
      "packages/desktop/crates/client/tests/finish.rs",
    ])

    const scanned = scanChanges(
      [
        { status: "M", filePath: "packages/cli/src/main.ts" },
        { status: "M", filePath: "packages/cli/test/run.test.ts" },
        { status: "M", filePath: "go/cli/common_test.go" },
        { status: "M", filePath: "go/update/replace_test.go" },
        { status: "M", filePath: "packages/desktop/crates/state/src/evidence.rs" },
        { status: "M", filePath: "packages/desktop/crates/state/tests/logic/automations.rs" },
        { status: "M", filePath: "packages/desktop/crates/client/tests/finish.rs" },
        { status: "M", filePath: "packages/desktop/features/files/src/preview.rs" },
        { status: "A", filePath: "packages/desktop/features/files/src/preview/tests.rs" },
      ],
      (filePath) =>
        filePath.endsWith("evidence.rs") ? "fn bug() {}\n#[cfg(test)]\nmod tests {\n#[test]\nfn a() {}\n}\n" : "",
      (filePath) => {
        if (filePath.endsWith("evidence.rs")) return "fn fix() {}\n#[cfg(test)]\nmod tests {\n#[test]\nfn b() {}\n}\n"

        if (filePath.endsWith("replace_test.go"))
          return "package update\nfunc TestMain(m *testing.M) {}\nfunc TestChanged(t *testing.T) {}\n"

        return "package cli\nfunc helper() {}\n"
      },
      (filePath) => existingBase.has(filePath),
      (filePath) => existingHead.has(filePath),
    )

    expect(scanned.code).toBe(true)
    expect(scanned.unjudged).toEqual([
      {
        file: "packages/desktop/features/files/src/preview/tests.rs",
        result: "unjudged",
        detail: "new Rust unit test file cut off by restored base module",
      },
    ])

    expect(scanned.commands).toEqual([
      {
        runner: "vitest",
        dir: "packages/cli",
        config: "@vibest/vitest/config",
        files: ["packages/cli/test/run.test.ts"],
      },
      {
        runner: "go",
        target: "./update",
        files: [{ file: "go/update/replace_test.go", tests: ["TestChanged"] }],
      },
      {
        runner: "rust",
        crate: "packages/desktop/crates/state",
        flag: "--lib",
        targetSrc: "packages/desktop/crates/state/src/lib.rs",
        files: [{ file: "packages/desktop/crates/state/src/evidence.rs", prefix: "evidence::tests::" }],
      },
      {
        runner: "rust",
        crate: "packages/desktop/crates/state",
        flag: "--test logic",
        targetSrc: "packages/desktop/crates/state/tests/logic/main.rs",
        files: [{ file: "packages/desktop/crates/state/tests/logic/automations.rs", prefix: "" }],
      },
      {
        runner: "rust",
        crate: "packages/desktop/crates/client",
        flag: "--test finish",
        targetSrc: "packages/desktop/crates/client/tests/finish.rs",
        files: [{ file: "packages/desktop/crates/client/tests/finish.rs", prefix: "" }],
      },
    ])

    expect(scanned.needs).toEqual({ node: true, go: true, rust: true, play: false })
  })
})

describe("prove runner outcomes, verdicts, waivers, and report", () => {
  test("treats Vitest missing-API/module/export failures as unjudged while counting assertions and thrown crashes", () => {
    const report = JSON.stringify({
      testResults: [
        {
          name: "/repo/packages/core/test/assert.test.ts",
          status: "failed",
          assertionResults: [
            { status: "failed", fullName: "catches bug", failureMessages: ["AssertionError: 1 !== 2"] },
          ],
        },
        {
          name: "/repo/packages/core/test/crash.test.ts",
          status: "failed",
          assertionResults: [
            {
              status: "failed",
              fullName: "throws on bad input",
              failureMessages: ["TypeError: Cannot read properties of undefined (reading 'id')"],
            },
          ],
        },
        {
          name: "/repo/packages/core/test/new-api.test.ts",
          status: "failed",
          assertionResults: [
            { status: "passed", fullName: "old case", failureMessages: [] },
            {
              status: "failed",
              fullName: "calls new method",
              failureMessages: ["TypeError: feed.readProjects is not a function"],
            },
          ],
        },
        {
          name: "/repo/packages/core/test/new-ctor.test.ts",
          status: "failed",
          assertionResults: [
            {
              status: "failed",
              fullName: "constructs new class",
              failureMessages: ["TypeError: undefined is not a constructor"],
            },
          ],
        },
        {
          name: "/repo/packages/core/test/missing-mod.test.ts",
          status: "failed",
          message: "Cannot find module '../src/new.ts'",
          assertionResults: [],
        },
        {
          name: "/repo/packages/core/test/pass.test.ts",
          status: "passed",
          assertionResults: [{ status: "passed", fullName: "ok", failureMessages: [] }],
        },
      ],
    })

    const results = vitestOutcome(
      "/repo",
      [
        "packages/core/test/assert.test.ts",
        "packages/core/test/crash.test.ts",
        "packages/core/test/new-api.test.ts",
        "packages/core/test/new-ctor.test.ts",
        "packages/core/test/missing-mod.test.ts",
        "packages/core/test/pass.test.ts",
      ],
      report,
      "",
    )

    expect(results.map((entry) => [entry.file, entry.result])).toEqual([
      ["packages/core/test/assert.test.ts", "failed"],
      ["packages/core/test/crash.test.ts", "failed"],
      ["packages/core/test/new-api.test.ts", "unjudged"],
      ["packages/core/test/new-ctor.test.ts", "unjudged"],
      ["packages/core/test/missing-mod.test.ts", "unjudged"],
      ["packages/core/test/pass.test.ts", "passed"],
    ])
  })

  test("attributes Go and Rust outcomes only to changed files even when another test in the same package fails", () => {
    const goOutput = [
      JSON.stringify({ Action: "run", Package: "p", Test: "TestChanged" }),
      JSON.stringify({ Action: "pass", Package: "p", Test: "TestChanged" }),
      JSON.stringify({ Action: "run", Package: "p", Test: "TestOther/sub" }),
      JSON.stringify({ Action: "output", Package: "p", Test: "TestOther/sub", Output: "other_test.go:9: boom\n" }),
      JSON.stringify({ Action: "fail", Package: "p", Test: "TestOther/sub" }),
      JSON.stringify({ Action: "fail", Package: "p", Test: "TestOther" }),
      JSON.stringify({ Action: "fail", Package: "p" }),
    ].join("\n")

    expect(
      goOutcome(
        [
          { file: "go/p/changed_test.go", tests: ["TestChanged"] },
          { file: "go/p/unrun_test.go", tests: ["TestMissing"] },
        ],
        1,
        goOutput,
      ).map((entry) => [entry.file, entry.result]),
    ).toEqual([
      ["go/p/changed_test.go", "passed"],
      ["go/p/unrun_test.go", "unjudged"],
    ])

    const goBuildFail = [
      JSON.stringify({ Action: "build-output", Output: "cli/server_test.go:2: undefined: replaceLockPath\n" }),
      JSON.stringify({ Action: "fail", Package: "p" }),
    ].join("\n")

    expect(goOutcome([{ file: "go/cli/server_test.go", tests: ["TestServer"] }], 1, goBuildFail)[0].result).toBe(
      "unjudged",
    )

    const rustStdout = [
      "running 3 tests",
      "test evidence::tests::changed ... ok",
      "test other::tests::unrelated ... FAILED",
      "",
      "failures:",
      "",
      "---- other::tests::unrelated stdout ----",
      "unrelated panic",
      "",
      "failures:",
      "    other::tests::unrelated",
      "",
      "test result: FAILED. 1 passed; 1 failed;",
    ].join("\n")

    expect(
      rustOutcome(
        [
          { file: "packages/desktop/crates/state/src/evidence.rs", prefix: "evidence::tests::" },
          { file: "packages/desktop/crates/state/src/unrun.rs", prefix: "unrun::tests::" },
        ],
        101,
        rustStdout,
      ).map((entry) => [entry.file, entry.result]),
    ).toEqual([
      ["packages/desktop/crates/state/src/evidence.rs", "passed"],
      ["packages/desktop/crates/state/src/unrun.rs", "unjudged"],
    ])

    const rustOwnFail = [
      "test evidence::tests::finds ... FAILED",
      "failures:",
      "---- evidence::tests::finds stdout ----",
      "assertion failed",
      "failures:",
      "    evidence::tests::finds",
    ].join("\n")

    const own = rustOutcome(
      [{ file: "packages/desktop/crates/state/src/evidence.rs", prefix: "evidence::tests::" }],
      101,
      rustOwnFail,
    )

    expect(own[0].result).toBe("failed")
    expect(own[0].detail).toContain("assertion failed")

    const cargoJson = [
      JSON.stringify({
        reason: "compiler-artifact",
        target: { src_path: "/repo/packages/desktop/crates/client/tests/finish.rs" },
        profile: { test: true },
        executable: "/repo/target/debug/deps/finish-client",
      }),
      JSON.stringify({
        reason: "compiler-message",
        target: { src_path: "/repo/packages/desktop/crates/state/src/lib.rs" },
        message: { level: "error", rendered: "error[E0061]: wrong arg count" },
      }),
    ].join("\n")

    const parsed = parseCargoJson(cargoJson, "")

    expect(parsed.binaries.get("/repo/packages/desktop/crates/client/tests/finish.rs")).toBe(
      "/repo/target/debug/deps/finish-client",
    )
    expect(parsed.binaries.get("/repo/packages/desktop/crates/state/tests/finish.rs")).toBeUndefined()
    expect(parsed.errors.get("/repo/packages/desktop/crates/state/src/lib.rs")).toEqual([
      "error[E0061]: wrong arg count",
    ])
  })

  test("handles play outcomes, single unjudged verdict, waivers, and prints each file once with its detail", () => {
    const playFail = playOutcome(
      ["packages/desktop/features/changes/scripts/seen.json"],
      1,
      '  not so: any(.elements[]; .key == "seen")\nrune: frame 1\nfailed: captures/a\n',
    )

    expect(playFail[0].result).toBe("failed")
    expect(playFail[0].detail).toContain('not so: any(.elements[]; .key == "seen")')
    expect(playOutcome(["a.json"], 1, "jq: error: syntax error\nfailed: captures/a\n")[0].result).toBe("unjudged")
    expect(playOutcome(["a.json"], 0, "ok\n")[0].result).toBe("passed")

    expect(verdict([])).toBe("no_tests")
    expect(verdict([{ result: "unjudged" }, { result: "failed" }])).toBe("proven")
    expect(verdict([{ result: "passed" }])).toBe("not_proven")
    expect(verdict([{ result: "passed" }, { result: "unjudged" }])).toBe("unprovable")

    expect(waiver("- Prove: N/A: colour only\n")).toBe("colour only")
    expect(waiver("<!-- Prove: N/A: example -->\nProve: N/A:\n")).toBeNull()

    const report = formatReport(
      "proven",
      [
        { file: "packages/core/test/a.test.ts", result: "failed", detail: "AssertionError: 1 !== 2" },
        { file: "packages/core/test/b.test.ts", result: "passed", detail: "" },
      ],
      null,
    )

    expect(report.match(/packages\/core\/test\/a\.test\.ts/g)?.length).toBe(1)
    expect(report).toContain("AssertionError: 1 !== 2")
    expect(report).not.toContain("### packages/core/test/a.test.ts")

    const failing = formatReport("no_tests", [], null)

    expect(failing).toContain("re-run failed jobs")
    expect(failing).toContain("Prove: N/A: <why>")

    const waived = formatReport("unprovable", [{ file: "a.rs", result: "unjudged", detail: "cut off" }], "moved tests")

    expect(waived).toContain("author's reason: moved tests")
    expect(waived).not.toContain("re-run failed jobs")
  })

  test("treats a play waiting in vain for an element as failed with that line in detail", () => {
    const waited = playOutcome(
      ["packages/desktop/features/hub/scripts/attention-answered-notice.json"],
      1,
      'captures/hub-attention-answered-notice-3.0-light\nrune: running headless\nscript: no element with key "message-1" after 5 s\nfailed: captures/hub-attention-answered-notice-3.0-light\n',
    )

    expect(waited[0].result).toBe("failed")
    expect(waited[0].detail).toContain('script: no element with key "message-1" after 5 s')
  })
})
