// A text and a PDF the person sent open when they are pressed: just after they were sent, and in a client that was opened again.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

import {
  by,
  enter,
  has,
  hasWords,
  input,
  nodes,
  openTab,
  OUT,
  pic,
  project,
  rune,
  sleep,
  tap,
  type,
  until,
} from "./hand.mjs"

const text = "BT /F1 24 Tf 40 100 Td (On Tuesdays) Tj ET"
fs.writeFileSync(
  OUT + "/plants.pdf",
  `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${text.length}>>stream
${text}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`,
)

const shown = (words) => () => rune("tree", "--compact").includes(words)
const files = () => nodes().filter((n) => /^chat-file-/.test(n.key ?? ""))
const press = async (harness, when) => {
  console.log(
    "  files:",
    files()
      .map((n) => [n.role, n.name].join(" "))
      .join(" / "),
  )
  for (const [name, wanted] of [
    ["delivery.md", "For " + harness],
    ["plants.pdf", "Cannot open this link"],
  ]) {
    const it = files().findLast((n) => (n.name ?? "").includes(name))
    if (!it) {
      console.log("  NO CHIP of", name)
      continue
    }
    await tap(it.key)
    await until(shown(wanted), 10, name + " opened")
    await pic(harness + "-" + when + "-" + name.split(".")[0])
  }
}

for (const [harness, session] of Object.entries(by)) {
  console.log("\n################ " + harness)
  const pane = await openTab(session)
  fs.writeFileSync(OUT + "/delivery.md", `# Delivery\n\nFor ${harness}, on Tuesdays.\n`)
  await input({ drop_files: { paths: [OUT + "/delivery.md", OUT + "/plants.pdf"], key: "chat-field-" + pane } })
  await tap("chat-field-" + pane)
  await type("What is in the picture")
  await pic(harness + "-dropped")
  await enter()
  await until(hasWords(/picture came with your message/), 60, "the answer")
  await sleep(2500)
  await press(harness, "sent")
}

console.log("\n################ the client closed and opened again")
await input({ type: "key", name: "q", logo: true })
await sleep(3000)
execFileSync("bash", ["-c", process.env.CLIENT], { stdio: "ignore" })
await until((all) => has(all, /^project-/), 30, "the project")
if (project) await tap(project.key)
for (const [harness, session] of Object.entries(by)) {
  console.log("\n################ " + harness + " again")
  await openTab(session)
  await sleep(1500)
  await press(harness, "again")
}
fs.writeFileSync(OUT + "/tree-end.json", rune("tree", "--compact"))
