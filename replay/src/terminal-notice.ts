import fs from "node:fs"
import path from "node:path"

import { shownTail } from "../../packages/core/src/session/screen.ts"
import { generatedId } from "../../packages/schema/src/id-form.ts"

export interface ExpectedExit {
  readonly root: string
  readonly recipient: string
  readonly owner: string
  readonly notice: () => { readonly projectId: string; readonly title: string; readonly text: string } | undefined
}

const saved = /^ \(its last lines, each cut to 200 characters; the ([1-9]\d*) lines read are saved to ([^\n]+)\)$/
const filename = /^spill_[0-9a-f]{11,}_[0-9a-z]{8}_(ses_[0-9A-Za-z]{26})_terminal\.txt$/

const verifySpill = (exit: ExpectedExit, projectId: string, header: string, shown: string) => {
  const match = saved.exec(header)

  if (!match || !generatedId("prj").test(projectId)) throw new Error("invalid terminal spill header or project")

  const file = match[2]!
  const name = path.basename(file)
  const relative = path.join("tmp", `vibest-${process.getuid!()}`, projectId, "scratchpad", name)

  if (
    filename.exec(name)?.[1] !== exit.owner ||
    file !== path.join(exit.root, relative) ||
    fs.realpathSync(file) !== path.join(fs.realpathSync(exit.root), relative) ||
    !fs.lstatSync(file).isFile()
  )
    throw new Error("terminal spill is not the child's project scratchpad file")

  const full = fs.readFileSync(file, "utf8")

  if (String(full.split("\n").length) !== match[1] || full === shown || shownTail(full) !== shown)
    throw new Error("terminal spill does not match its line count and displayed tail")
}

export const terminalNotice = (
  text: string,
  session: string | undefined,
  exit: ExpectedExit,
  placeholder: (screen: string) => string,
) => {
  const notice = exit.notice()

  if (session !== exit.recipient || notice?.text !== text)
    throw new Error("not the child's exit notice in the root inbox")

  const prefix = `<vibest-message>\n<message>\n${exit.owner} (${notice.title}) (pi) exited\n\nIts terminal shows`
  const suffix = "\n</message>\n</vibest-message>"

  if (!text.startsWith(prefix) || !text.endsWith(suffix)) throw new Error("invalid child exit notice")

  const match = /^([^\n]*):\n\n([\s\S]+)$/.exec(text.slice(prefix.length, -suffix.length))

  if (!match) throw new Error("missing terminal screen")

  const shown = match[2]!

  if (shown.includes("\n\nNot delivered:\n\n") || shown.includes("</message>"))
    throw new Error("unexpected content after the terminal screen")

  if (match[1]) verifySpill(exit, notice.projectId, match[1], shown)
  else if (shown.trim() !== shown || shownTail(shown) !== shown) throw new Error("invalid short terminal screen")

  return `${prefix}:\n${placeholder(`\n${shown}`)}${suffix}`
}
