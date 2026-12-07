import { expect, test } from "bun:test"
import path from "node:path"

const root = path.join(import.meta.dir, "../..")

const dryRun = () => {
  const text = Bun.spawnSync(["pnpm", "exec", "turbo", "run", "build", "--dry=json"], { cwd: root }).stdout.toString()

  return JSON.parse(text.slice(text.indexOf("{"))) as {
    globalCacheInputs: { files: Record<string, string> }
    tasks: ReadonlyArray<{ taskId: string; inputs: Record<string, string> }>
  }
}

const inputsOf = (task: string) => Object.keys(dryRun().tasks.find((each) => each.taskId === task)!.inputs)

test("every key holds the tool versions mise.toml pins", () => {
  expect(Object.keys(dryRun().globalCacheInputs.files)).toContain("mise.toml")
})

test("the CLI build key holds the Rust toolchain and sources, not the integration tests cargo build never compiles", () => {
  const inputs = inputsOf("@vibest/cli#build")

  expect(inputs).toContain("../../rust-toolchain.toml")
  expect(inputs).toContain("../../crates/vibest/src/lib.rs")
  expect(inputs.filter((file) => /^\.\.\/\.\.\/crates\/[^/]+\/tests\//.test(file))).toEqual([])
})

test("the agy and grok build keys hold the shared harness file writer", () => {
  expect(inputsOf("@vibest/harness-agy#build")).toContain("../../tools/harness-files.ts")
  expect(inputsOf("@vibest/harness-grok#build")).toContain("../../tools/harness-files.ts")
})
