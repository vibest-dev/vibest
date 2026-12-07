const tasks = process.argv.slice(2).filter((arg) => !arg.startsWith("-"))
const flags = process.argv.slice(2).filter((arg) => arg.startsWith("-"))
const base = process.env.TURBO_SCM_BASE ?? "origin/main"

const query = Bun.spawnSync([
  "turbo",
  "query",
  `query { affectedTasks(base: ${JSON.stringify(base)}, tasks: ${JSON.stringify(tasks)}) { items { fullName name command } } }`,
])

if (query.exitCode !== 0) {
  process.stderr.write(query.stderr)
  process.exit(query.exitCode)
}

const {
  data,
}: {
  data: { affectedTasks: { items: ReadonlyArray<{ fullName: string; name: string; command: string | null }> } }
} = JSON.parse(query.stdout.toString())

const affected = data.affectedTasks.items.flatMap((task) =>
  tasks.includes(task.name) && task.command !== null ? [task.fullName] : [],
)

console.log(`affected since ${base}: ${affected.length === 0 ? "nothing" : affected.join(" ")}`)

if (affected.length > 0)
  process.exit(
    Bun.spawnSync(["turbo", "run", ...affected, ...flags], { stdio: ["inherit", "inherit", "inherit"] }).exitCode,
  )
