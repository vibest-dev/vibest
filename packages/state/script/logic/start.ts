import {
  agentRows,
  chosenHarness,
  firstPrompt,
  harnessRows,
  nextMenuHover,
  shortPath,
  switchDraft,
} from "../../src/start.ts"
import type { VibestHarness } from "../../src/vibest-model.ts"
import { answers } from "./case.ts"

const chosen = answers("chosenHarness", (i: { harnesses: readonly VibestHarness[]; picked: string | null }) =>
  chosenHarness(i.harnesses, i.picked),
)

const path = answers("shortPath", (i: { directory: string; home: string }) => shortPath(i.directory, i.home))

const prompt = answers("firstPrompt", (i: { text: string }) => firstPrompt(i.text))

interface Switch {
  readonly from: string | null
  readonly current: string
  readonly to: string
}

const drafts = answers("switchDraft", (i: { switches: readonly Switch[] }) => {
  const kept = new Map<string, string>()

  return i.switches.map(({ from, current, to }) => switchDraft(kept, from, current, to))
})

const menu = answers("harnessRows", (i: { harnesses: readonly VibestHarness[] }) => harnessRows(i.harnesses))

const space = answers(
  "agentRows",
  (i: { known: readonly { readonly key: string; readonly installed: boolean }[]; failed: boolean }) =>
    agentRows(i.known, i.failed),
)

const hover = answers("nextMenuHover", (i: { ids: readonly string[]; current: string | null; key: "up" | "down" }) =>
  nextMenuHover(i.ids, i.current, i.key),
)

const harnesses: readonly VibestHarness[] = [
  { id: "codex", availability: "setup" },
  { id: "claude", availability: "available" },
  { id: "opencode", availability: "missing" },
  { id: "pi", availability: "available" },
  { id: "grok", availability: "outdated" },
]

const known = [
  { key: "codex", installed: false },
  { key: "claude", installed: true },
  { key: "opencode", installed: false },
  { key: "pi", installed: true },
  { key: "grok", installed: false },
]

const ids = ["claude", "pi", "grok"]

export const start = () => [
  chosen("the picked harness, while it can start", { harnesses, picked: "pi" }),
  chosen("a picked one that cannot start gives way to the first that can", { harnesses, picked: "codex" }),
  chosen("nothing is chosen while none can start", {
    harnesses: [{ id: "codex", availability: "missing" }],
    picked: null,
  }),
  path("a folder under home starts with ~", { directory: "/Users/me/code/demo", home: "/Users/me" }),
  path("another folder is written in full", { directory: "/Users/meet/demo", home: "/Users/me" }),
  prompt("the task goes out without the blank lines around it", { text: "\n  fix the tests \n" }),
  drafts("each project keeps its own draft; back on its start page the text is there again", {
    switches: [
      { from: null, current: "", to: "a" },
      { from: "a", current: "fix the login", to: "b" },
      { from: "b", current: "write docs", to: "a" },
      { from: "a", current: "fix the login page", to: "b" },
    ],
  }),
  menu("1 to 9 start the harnesses that can start; each of the others says why it cannot", { harnesses }),
  menu("after nine there is no number", {
    harnesses: Array.from({ length: 10 }, (_, n) => ({ id: `harness-${n + 1}`, availability: "available" as const })),
  }),
  space("in a space the installed agents come first, then two that are not installed", { known, failed: false }),
  space("when the check failed only the installed agents of last time are offered", { known, failed: true }),
  hover("the first press of down selects the first row", { ids, current: null, key: "down" }),
  hover("the first press of up selects the last row", { ids, current: null, key: "up" }),
  hover("after the last row comes the first", { ids, current: "grok", key: "down" }),
]
