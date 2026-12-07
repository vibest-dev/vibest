import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"

const root = path.join(import.meta.dir, "../..")

const text = Bun.spawnSync(["pnpm", "exec", "turbo", "run", "build", "--dry=json"], { cwd: root }).stdout.toString()

const dry: {
  globalCacheInputs: { files: Record<string, string> }
  tasks: ReadonlyArray<{
    taskId: string
    directory: string
    dependencies: ReadonlyArray<string>
    inputs: Record<string, string>
  }>
} = JSON.parse(text.slice(text.indexOf("{")))

const task = (id: string) => dry.tasks.find((each) => each.taskId === id)!

const workspaceImports = (directory: string) => {
  const names = new Set<string>()

  for (const folder of ["src", "hooks", "script"]) {
    const full = path.join(root, directory, folder)

    if (!fs.existsSync(full)) continue

    for (const file of fs.readdirSync(full, { recursive: true, encoding: "utf8" })) {
      if (!/\.(ts|mjs)$/.test(file)) continue

      for (const match of fs.readFileSync(path.join(full, file), "utf8").matchAll(/from "(@vibest\/[a-z-]+)/g)) {
        names.add(match[1]!)
      }
    }
  }

  return names
}

test("every key holds the tool versions mise.toml pins", () => {
  expect(Object.keys(dry.globalCacheInputs.files)).toContain("mise.toml")
})

test("the CLI build key holds the Rust toolchain and sources, not the integration tests cargo build never compiles", () => {
  const inputs = Object.keys(task("@vibest/cli#build").inputs)

  expect(inputs).toContain("../../rust-toolchain.toml")
  expect(inputs).toContain("../../crates/vibest/src/lib.rs")
  expect(inputs.filter((file) => /^\.\.\/\.\.\/crates\/[^/]+\/tests\//.test(file))).toEqual([])
})

test("every harness build depends on the workspace packages it bundles", () => {
  const builds = dry.tasks.filter((each) => /^@vibest\/harness-[a-z]+#build$/.test(each.taskId))

  expect(builds.length).toBeGreaterThan(0)

  for (const build of builds) {
    for (const name of workspaceImports(build.directory)) expect(build.dependencies).toContain(`${name}#build`)
  }
})

test("the agy and grok build keys hold the shared harness file writer", () => {
  expect(Object.keys(task("@vibest/harness-agy#build").inputs)).toContain("../../tools/harness-files.ts")
  expect(Object.keys(task("@vibest/harness-grok#build").inputs)).toContain("../../tools/harness-files.ts")
})

const lintedDirectories = () => {
  const lintText = Bun.spawnSync(["pnpm", "exec", "turbo", "run", "lint", "--dry=json"], {
    cwd: root,
  }).stdout.toString()

  const lint: { tasks: ReadonlyArray<{ package: string; directory: string; command: string }> } = JSON.parse(
    lintText.slice(lintText.indexOf("{")),
  )

  return lint.tasks
    .filter((each) => each.package !== "//" && each.command !== "<NONEXISTENT>")
    .map((each) => `${each.directory}/`)
}

const skippedByLintRoot = () => {
  const scripts: Record<string, string> = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts

  return [...scripts["lint:root"]!.matchAll(/--ignore-pattern '([^']+)\/\*\*'/g)].map((match) => `${match[1]!}/`)
}

test("every file lint:root skips is linted by its workspace package's lint task", () => {
  const linted = lintedDirectories()
  const skipped = skippedByLintRoot()

  expect(skipped.length).toBeGreaterThan(0)

  const files = Bun.spawnSync(["git", "ls-files", "*.[jt]s", "*.[cm][jt]s", "*.[jt]sx"], { cwd: root })
    .stdout.toString()
    .trim()
    .split("\n")

  expect(
    files.filter(
      (file) => skipped.some((prefix) => file.startsWith(prefix)) && !linted.some((prefix) => file.startsWith(prefix)),
    ),
  ).toEqual([])
})
