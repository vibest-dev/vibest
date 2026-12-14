import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"

const root = path.join(import.meta.dir, "../..")

const output = (command: string[]) => {
  const result = Bun.spawnSync(command, { cwd: root })

  if (!result.success) throw new Error(result.stderr.toString() || result.stdout.toString())

  return result.stdout.toString().trim()
}

const text = output(["pnpm", "exec", "turbo", "run", "build", "typecheck", "lint", "test", "pack:npm", "--dry=json"])

const dry: {
  globalCacheInputs: { files: Record<string, string> }
  tasks: ReadonlyArray<{
    taskId: string
    command: string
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

test("go.work's toolchain is the Go mise.toml pins", () => {
  const mise = Bun.TOML.parse(fs.readFileSync(path.join(root, "mise.toml"), "utf8")) as Record<
    string,
    Record<string, string>
  >

  const goWork = fs.readFileSync(path.join(root, "go.work"), "utf8")

  expect(goWork).toContain(`\ntoolchain go${mise.tools!.go!}\n`)
})

test("every key holds the tool versions mise.toml pins", () => {
  expect(Object.keys(dry.globalCacheInputs.files)).toContain("mise.toml")
})

test("the CLI build depends on the Go module's build, whose key holds the sources, not the tests go build never compiles", () => {
  const inputs = Object.keys(task("go#build").inputs)

  expect(task("@vibest/cli#build").dependencies).toContain("go#build")
  expect(inputs).toContain("go.mod")
  expect(inputs).toContain("cli/cli.go")
  expect(inputs.filter((file) => /(_test\.go|(^|\/)testdata\/)/.test(file))).toEqual([])
})

test("every harness build depends on the workspace packages it bundles", () => {
  const builds = dry.tasks.filter((each) => /^@vibest\/harness-[a-z]+#build$/.test(each.taskId))

  expect(builds.length).toBeGreaterThan(0)

  for (const build of builds) {
    for (const name of workspaceImports(build.directory)) expect(build.dependencies).toContain(`${name}#build`)
  }
})

test("standalone harness builds use the writer and CLI version, not the built CLI", () => {
  const writer = task("@vibest/harness-build#build")

  for (const file of ["src/cli.ts", "src/write.ts", "package.json"]) {
    expect(Object.keys(writer.inputs)).toContain(file)

    for (const target of ["build", "pack:npm"])
      expect(Object.keys(task(`@vibest/cli#${target}`).inputs)).toContain(`../../tools/harness-build/${file}`)
  }

  for (const harness of ["agy", "claude", "grok", "opencode", "pi"]) {
    const build = task(`@vibest/harness-${harness}#build`)
    expect(task("@vibest/cli#build").dependencies).toContain(build.taskId)
    const dependencies = new Set(build.dependencies)

    for (const id of dependencies) for (const dependency of task(id).dependencies) dependencies.add(dependency)

    expect(Object.keys(build.inputs)).toContain("../cli/package.json")
    expect(dependencies.has(writer.taskId)).toBe(true)
    expect(dependencies.has("@vibest/cli#build")).toBe(false)
  }

  for (const harness of ["agy", "grok"])
    expect(task(`@vibest/harness-${harness}#test`).dependencies).toContain("@vibest/cli#build")
})

test("Vitest runs hash their shared config, setup, reporter and process cleanup", () => {
  const owner = task("@vibest/vitest#typecheck")
  const tests = dry.tasks.filter((each) => each.taskId.endsWith("#test") && each.command.includes("vitest"))

  expect(tests.length).toBeGreaterThan(0)

  for (const run of tests) {
    expect(run.command, run.taskId).toContain("--config @vibest/vitest/config")
    expect(run.dependencies, run.taskId).toContain(owner.taskId)
  }

  for (const file of [
    "vitest.config.ts",
    "vitest.setup.ts",
    "vitest.globalSetup.ts",
    "failed-tests.ts",
    "reap.ts",
    "reap-preload.ts",
  ])
    expect(Object.keys(owner.inputs)).toContain(`src/${file}`)
})

test("harness keys include the CLI manifest and the notice copied by Claude", () => {
  for (const harness of ["agy", "grok", "claude"])
    expect(Object.keys(task(`@vibest/harness-${harness}#typecheck`).inputs)).toContain("../cli/package.json")

  expect(Object.keys(task("@vibest/harness-claude#build").inputs)).toContain("../../NOTICE")
})

test("every file Oxlint selects belongs to one workspace lint command and its cache key", () => {
  const files = output(["pnpm", "exec", "oxlint", "--debug=files", "."]).split("\n")
  const owners = dry.tasks.filter((each) => each.taskId.endsWith("#lint") && each.command.includes("oxlint"))

  for (const { directory, command } of owners) {
    const cd = path.relative(path.join(root, directory), root)
    const lint = command.replace(" --no-error-on-unmatched-pattern", "")

    expect(["oxlint .", `cd ${cd} && oxlint ${directory}`]).toContain(lint)
  }

  expect(files[0]).toBeTruthy()

  for (const file of files) {
    const matches = owners.filter(({ directory }) => file.startsWith(`${directory}/`))

    expect(
      matches.map((each) => each.taskId),
      file,
    ).toHaveLength(1)
    const owner = matches[0]!
    expect(
      owner.inputs[path.relative(owner.directory, file)],
      `${file} missing from ${owner.taskId} inputs`,
    ).toBeDefined()
  }
})
