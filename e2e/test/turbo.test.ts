import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"

const root = path.join(import.meta.dir, "../..")

const text = Bun.spawnSync(["pnpm", "exec", "turbo", "run", "build", "typecheck", "--dry=json"], {
  cwd: root,
}).stdout.toString()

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

test("the agy and grok build keys hold the shared harness file writer", () => {
  expect(Object.keys(task("@vibest/harness-agy#build").inputs)).toContain("../../tools/harness-files.ts")
  expect(Object.keys(task("@vibest/harness-grok#build").inputs)).toContain("../../tools/harness-files.ts")
})

test("harness keys include the CLI manifest imported by TypeScript and the notice copied by Claude", () => {
  for (const harness of ["agy", "grok", "claude"])
    expect(Object.keys(task(`@vibest/harness-${harness}#typecheck`).inputs)).toContain("../cli/package.json")

  expect(Object.keys(task("@vibest/harness-claude#build").inputs)).toContain("../../NOTICE")
})

const lintText = Bun.spawnSync(["pnpm", "exec", "turbo", "run", "lint", "--dry=json"], { cwd: root }).stdout.toString()

const lintTasks: ReadonlyArray<{ package: string; directory: string; command: string }> = JSON.parse(
  lintText.slice(lintText.indexOf("{")),
).tasks

const linted = new Set(
  lintTasks.flatMap((each) => (each.package !== "//" && each.command !== "<NONEXISTENT>" ? [each.directory] : [])),
)

const lintRootPatterns = () => {
  const scripts: Record<string, string> = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts

  return [...scripts["lint:root"]!.matchAll(/--ignore-pattern '([^']+)'/g)].map((match) => match[1]!)
}

const holdsScripts = (directory: string): boolean =>
  fs
    .readdirSync(directory, { withFileTypes: true })
    .some((entry) =>
      entry.isDirectory()
        ? entry.name !== "node_modules" && entry.name !== "dist" && holdsScripts(path.join(directory, entry.name))
        : /\.[cm]?[jt]sx?$/.test(entry.name),
    )

test("lint:root skips only whole folders, and each is linted by its workspace package's lint task", () => {
  const patterns = lintRootPatterns()

  expect(patterns.length).toBeGreaterThan(0)
  expect(patterns.filter((pattern) => !/^[a-z0-9-]+(\/[a-z0-9-]+)?\/\*\*$/.test(pattern))).toEqual([])

  const folders = patterns.map((pattern) => pattern.slice(0, -"/**".length))
  const workspaces = new Set(lintTasks.flatMap((each) => (each.package === "//" ? [] : [each.directory])))

  const uncovered = folders.flatMap((folder) =>
    workspaces.has(folder)
      ? linted.has(folder) || !holdsScripts(path.join(root, folder))
        ? []
        : [folder]
      : fs
          .readdirSync(path.join(root, folder), { withFileTypes: true })
          .flatMap((entry) => (entry.isDirectory() ? [`${folder}/${entry.name}`] : []))
          .filter((child) => holdsScripts(path.join(root, child)) && !linted.has(child)),
  )

  expect(
    uncovered.map(
      (folder) =>
        `${folder} holds scripts and no lint task: a new package needs a lint script, or it is an untracked leftover of a moved or removed package`,
    ),
  ).toEqual([])
})
