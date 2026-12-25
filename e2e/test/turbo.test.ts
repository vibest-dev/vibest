import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"

const root = path.join(import.meta.dir, "../..")

const output = (command: string[]) => {
  const result = Bun.spawnSync(command, { cwd: root })

  if (!result.success) throw new Error(result.stderr.toString() || result.stdout.toString())

  return result.stdout.toString().trim()
}

const text = output(["pnpm", "exec", "turbo", "run", "lint", "--dry=json"])

const dry: {
  tasks: ReadonlyArray<{
    taskId: string
    command: string
    directory: string
    inputs: Record<string, string>
  }>
} = JSON.parse(text.slice(text.indexOf("{")))

const oxlintFiles = output(["pnpm", "exec", "oxlint", "--debug=files", "."]).split("\n")

test("go.work's toolchain is the Go mise.toml pins", () => {
  const mise = Bun.TOML.parse(fs.readFileSync(path.join(root, "mise.toml"), "utf8")) as Record<
    string,
    Record<string, string>
  >

  const goWork = fs.readFileSync(path.join(root, "go.work"), "utf8")

  expect(goWork).toContain(`\ntoolchain go${mise.tools!.go!}\n`)
})

test("every file Oxlint selects belongs to one workspace lint command and its cache key", () => {
  const owners = dry.tasks.filter((each) => each.taskId.endsWith("#lint") && each.command.includes("oxlint"))

  for (const { directory, command } of owners) {
    const cd = path.relative(path.join(root, directory), root)
    const lint = command.replace(" --no-error-on-unmatched-pattern", "")

    expect(["oxlint .", `cd ${cd} && oxlint ${directory}`]).toContain(lint)
  }

  expect(oxlintFiles[0]).toBeTruthy()

  for (const file of oxlintFiles) {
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
