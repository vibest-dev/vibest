import fs from "node:fs/promises"
import path from "node:path"

import { Slot, until } from "../acceptance/src/slot.ts"
import { entryRun, type Message, reply, sseHeaders, text } from "../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../e2e/src/world/shadow.ts"

type Listed = {
  data: Array<{ environmentId: string; sessionId: string; execution: { outcome: string | null } | null }>
}

const appPath = process.argv[2]

if (!appPath) {
  console.error("usage: bun walk/real-walk.ts <Vibest.app>")
  process.exit(2)
}

const root = path.resolve(import.meta.dirname, "..")
const outDir = path.join(root, "walk/out/walk")

await fs.mkdir(outDir, { recursive: true })

const received: Array<string> = []

const model = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (request) => {
    const body: { messages?: Array<Message> } = await request.json()
    const { messages = [] } = body
    const last = messages.at(-1)
    const says = last?.role === "user" ? text(last) : ""

    if (says) received.push(says)

    const words = says.includes("Mermaid")
      ? "Verified the Mermaid diagram and HTML preview."
      : "Alpha summary ready: Mermaid diagram and live HTML preview are in place."

    return new Response(entryRun(messages) ?? reply(words), { headers: sseHeaders })
  },
})

const slot = new Slot("walk", path.join(await fs.realpath("/tmp"), "dg"))

const removeSlot = async () => {
  try {
    await slot.remove()
  } catch {
    await Bun.sleep(20_000)
    await slot.remove().catch((error) => console.error("slot.remove retry:", String(error)))
  }
}

try {
  await slot.make()
  const bin = path.join(slot.work, "bin")
  await fs.mkdir(bin, { recursive: true })
  const hcPath = Bun.which("hc")
  const piPath = Bun.which("pi")

  if (!hcPath || !piPath) throw new Error(`missing tools: hc=${hcPath} pi=${piPath}`)
  await fs.symlink(await fs.realpath(hcPath), path.join(bin, "hc"))
  await fs.symlink(await fs.realpath(piPath), path.join(bin, "pi"))
  process.env.PATH = `${bin}:${process.env.PATH}`

  for (const name of [".zshenv", ".zprofile", ".zshrc", ".bash_env"]) {
    await fs.writeFile(path.join(slot.home, name), `export PATH="${slot.env().PATH}"\nexport PS1='%1~ %# '\n`)
  }

  await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${model.port}/v1` } })

  const alphaDir = await slot.fixtureRepository("alpha", "# Alpha\n")
  await slot.ok(alphaDir, ["git", "remote", "add", "origin", "https://github.com/me/alpha.git"])
  await fs.mkdir(path.join(alphaDir, "site"), { recursive: true })
  await fs.mkdir(path.join(alphaDir, "src"), { recursive: true })

  await fs.writeFile(
    path.join(alphaDir, "README.md"),
    [
      "# Alpha Release Notes",
      "",
      "Overview of the desktop pipeline with a Mermaid flowchart and expandable details.",
      "",
      "```mermaid",
      "flowchart LR",
      "  A[Request] --> B{Valid?}",
      "  B -->|Yes| C[Render]",
      "  B -->|No| D[Retry]",
      "```",
      "",
      "<details>",
      "<summary>Build targets and notes</summary>",
      "",
      "- macOS 26 desktop bundle",
      "- Live WKWebView preview",
      "",
      "</details>",
      "",
    ].join("\n"),
  )

  await fs.writeFile(
    path.join(alphaDir, "site/index.html"),
    [
      "<!doctype html>",
      "<html>",
      "<head>",
      "<meta charset='utf-8'>",
      "<title>Live Web Preview</title>",
      "<style>",
      "  body { margin: 0; font-family: -apple-system, sans-serif; background: #1d4ed8; color: #ffffff; padding: 40px; }",
      "  .card { background: #1e3a8a; border: 3px solid #93c5fd; border-radius: 16px; padding: 32px; max-width: 520px; }",
      "  h1 { margin: 0 0 12px; font-size: 32px; }",
      "  p { margin: 0; font-size: 18px; color: #dbeafe; }",
      "</style>",
      "</head>",
      "<body>",
      "  <div class='card'>",
      "    <h1>Live Web Preview</h1>",
      "    <p>Rendered inside Vibest Files with macOS WKWebView.</p>",
      "  </div>",
      "</body>",
      "</html>",
      "",
    ].join("\n"),
  )

  await fs.writeFile(
    path.join(alphaDir, "src/app.ts"),
    [
      "export function formatRate(ms: number): string {",
      "  return `${ms.toFixed(1)} ms`",
      "}",
      "",
      "export const releaseChannel = 'stable'",
      "",
    ].join("\n"),
  )

  await slot.ok(alphaDir, ["git", "add", "."])
  await slot.ok(alphaDir, ["git", "commit", "-m", "Add README with Mermaid, HTML preview, and src/app.ts"])

  await fs.writeFile(
    path.join(alphaDir, "src/app.ts"),
    [
      "export function formatRate(ms: number): string {",
      "  if (!Number.isFinite(ms)) return 'n/a'",
      "  return `${ms.toFixed(1)} ms`",
      "}",
      "",
      "export const releaseChannel = 'beta'",
      "export const runeRevision = 'cce1a4789'",
      "",
    ].join("\n"),
  )
  await fs.writeFile(path.join(alphaDir, "notes.md"), "# Follow-up\n\nCheck Mermaid and live web pages.\n")

  const betaDir = await slot.fixtureRepository("beta", "# Beta\n\nSecond project for sidebar drag ordering.\n")
  await slot.ok(betaDir, ["git", "remote", "add", "origin", "https://github.com/me/beta.git"])

  await piTrust(slot.pi, alphaDir)
  await slot.start()
  await slot.vibest(alphaDir, ["project", "add"])
  await slot.vibest(betaDir, ["project", "add"])

  const startOut = await slot.vibest(
    alphaDir,
    ["--harness", "pi", "--runtime", "hc", "--detach", "--", "Summarize alpha"],
    90_000,
  )

  const sessionId = /ses_[0-9A-Za-z]{26}/.exec(startOut)?.[0]

  if (!sessionId) throw new Error(`no session id in: ${startOut}`)

  const current = async () =>
    (await slot.json<Listed>(alphaDir, ["ls"])).data.find((one) => one.sessionId === sessionId)

  await until("initial Pi turn", async () => (await current())?.execution?.outcome === "completed", 90_000)

  const envId = (await current())!.environmentId
  await slot.vibest(alphaDir, ["attention", "open", "Ship the Rune upgrade to beta?"])

  received.length = 0
  const worldPath = path.join(slot.work, "world.json")
  await fs.writeFile(
    worldPath,
    JSON.stringify(
      {
        env: slot.env(),
        alphaDir,
        betaDir,
        sessionId,
        sessionRowKey: `session-row-session:${envId}:${sessionId}`,
        paneChatKey: `pane-chat-session:${envId}:${sessionId}`,
      },
      null,
      2,
    ),
  )

  const walk = Bun.spawn(["python3", "-u", path.join(root, "walk/walk_app.py"), appPath, worldPath, outDir], {
    stdio: ["ignore", "inherit", "inherit"],
  })

  const rc = await walk.exited
  await fs.writeFile(path.join(outDir, "received.txt"), received.join("\n=====\n"))

  if (!received.some((m) => m.includes("Check the Mermaid diagram"))) {
    console.error("FAULT  fake model never received chat prompt:", JSON.stringify(received))
    process.exitCode = 1
  } else if (rc !== 0) {
    process.exitCode = rc
  }
} finally {
  model.stop(true)
  await removeSlot()
}
